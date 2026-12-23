// Breadboard: every Claude Code settings layer on one board, live.
//
// - A pane (/breadboard) with six tabs: Start, Settings, To check, History,
//   Presets and Ask. A band above the prompt opens it with one press.
// - A passive observer on `tool.check` that records which rule or hook decided
//   each tool call. It never changes a verdict: it returns what core decided.
// - Edits go to the settings files with a version check, are journalled per
//   project, and can be undone. Anything that loosens safety, or that writes
//   a hook, needs a second, explicit press that shows exactly what changes.
// - Breadboard's own store is treated as untrusted input: anything read back
//   from it is checked against the real settings paths and the profiles' own
//   rules before it is written anywhere.
//
// The host reads `on(...)` and `$.noun.method(...)` from source, so they are
// spelled literally, and helpers that take `$` are top-level functions.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, ElementTable, Register } from 'claude-code'

import type { ActivityRow, LiveChanges, TurnRow, BoardTab, Draft, Live, Mechanic, Recording, SnapshotLoop, SnapshotPedal, SnapshotPlaying, Pending, Snapshot, SnapshotApplied, SnapshotLayer, SnapshotParked } from '../types'
import {
  EDITABLE,
  MECHANIC_SYSTEM,
  MODE_TEXT,
  PROFILES,
  SOURCES,
  SOURCE_LABEL,
  SOURCE_ROLE,
  applyPatch,
  presetCard,
  ruleLine,
  briefing,
  classifyCommand,
  classifyRule,
  commandPrefix,
  countFriction,
  describeItem,
  describeUndo,
  direction,
  effective,
  hookScriptPath,
  inventory,
  invertOp,
  isGateHook,
  lint,
  missingRules,
  parseUndoOp,
  profileRules,
  rawSubjectOf,
  redact,
  removeHook,
  removeRule,
  restoreHook,
  revertPatch,
  sanitiseApplied,
  setKey,
  setupCounts,
  startingMode,
  subjectOf,
  suggestions,
} from './engine'
import type { Applied, FrictionCount, HookItem, Item, Layer, PhoneKey, Source, UndoOp } from './engine'
import { checkName, checkPedal, describeHooksOp, invertHooksOp, loopFindings, loopHooks, missingPedals, parseHooksOp, parseLoop, pedalOfHook, pedalText, playLoop, sanitisePlayRecord, stopLoop, suggestPedals, toHook } from './loop'
import type { HooksOp, Pedal, PlayRecord } from './loop'
import { loopAlt, loopSvg } from './loopsvg'
import { askedTo, messageLine, storyOf, turnSummary } from './story'
import { CARDS, DONE_LINE, SOUNDS, askLine, checkLive, nextSound } from './changes'
import type { Card, LiveKey } from './changes'
import type { LoopPicture, PictureBeat } from './loopsvg'
import { ACT_CLASSES, ACT_INFO, STEP_CLASS, STEP_CLASSES, STEP_INFO, actClassOf, hereParts, tallyActs } from './ontology'
import type { BeatSetup, StepBeat, StepClass } from './ontology'
import { LIST_OUTCOME, explainHook, explainRule, firstFew, groupEffects } from './explain'
import { actsAlt, actsSvg, checksAlt, checksSvg, decideAlt, decideSvg, dialAlt, dialSvg, historyAlt, historySvg, setupAlt, setupSvg, stackAlt, stackSvg } from './pictures'
import type { PresetState, StackLayer } from './pictures'

type $T = EngineInterface
type Els = ElementTable

const PANE = 'loop-pedal'
const REFRESH_MS = 4000
const ACTIVITY_MAX = 150
const JOURNAL_MAX = 30

const tabAtom = atom({ plugin: 'loop-pedal', key: 'tab' } as const, 'session' as BoardTab)
/** Where Claude is in the loop right now: drives the live beat on the Loop tab and the band. */
const liveAtom = atom({ plugin: 'loop-pedal', key: 'live' } as const, { phase: 'idle', tool: '', subject: '', laps: 0 } as Live)
const snapAtom = atom({ plugin: 'loop-pedal', key: 'snapshot' } as const, null as Snapshot | null, { shape: 'snap-3' })
const recordingAtom = atom({ plugin: 'loop-pedal', key: 'recording' } as const, { on: false, turn: 0, steps: [] } as Recording)
const draftAtom = atom({ plugin: 'loop-pedal', key: 'draft' } as const, null as Draft | null)
const activityAtom = atom({ plugin: 'loop-pedal', key: 'activity' } as const, [] as ActivityRow[], { shape: 'act-2' })
/** The messages you sent in this session, newest last: the story on This session tells each one. */
const turnsAtom = atom({ plugin: 'loop-pedal', key: 'turns' } as const, [] as TurnRow[])
const TURNS_MAX = 30
/** The message Claude is working on now, so each recorded call names it. Starts over when the mod reloads. */
let currentTurn: string | undefined
/** The live changes on for this project: a sound or a spoken line. Kept in the store, mirrored here for drawing. */
const changesAtom = atom({ plugin: 'loop-pedal', key: 'changes' } as const, {} as LiveChanges)
const changesKey = async ($: $T): Promise<string> => `changes:${(await resolvePaths($)).projectRoot}`
async function loadChanges($: $T): Promise<LiveChanges> {
  const live = checkLive(await $.store.get(await changesKey($)))
  await update($, changesAtom, () => live)
  return live
}
async function setChange($: $T, key: LiveKey, value: LiveChanges[LiveKey] | undefined): Promise<void> {
  const cur = checkLive(await $.store.get(await changesKey($)))
  const next = checkLive({ ...cur, [key]: value })
  await $.store.set(await changesKey($), next)
  await update($, changesAtom, () => next)
}
/** Plays or says it without holding up the turn; a machine with no player or voice just stays quiet. */
function sound($: $T, id: string | undefined): void {
  const s = SOUNDS.find(x => x.id === id)
  if (s) void $.audio.play({ asset: s.asset }).catch(() => undefined)
}
function speak($: $T, text: string): void {
  void $.audio.speak(text).catch(() => undefined)
}
const confirmAtom = atom({ plugin: 'loop-pedal', key: 'confirm' } as const, null as Pending | null)
const noticeAtom = atom({ plugin: 'loop-pedal', key: 'notice' } as const, '')
/** Whether the longer explanations are showing. Off by default: the board leads with pictures. */
const helpAtom = atom({ plugin: 'loop-pedal', key: 'help' } as const, false)
const mechanicAtom = atom({ plugin: 'loop-pedal', key: 'mechanic' } as const, { status: 'idle', question: '', answer: '' } as Mechanic)

// Module variables: rebuilt at each reload, which is fine (they are caches).
let paths: Paths | null = null
let signature = ''
/**
 * Whether the surface being drawn for shows pictures. The terminal has no Svg,
 * so it gets coloured rows instead. Set at the top of each pane draw, and read
 * only by the views that draw builds, with no await in between.
 */
let drawsPictures = false
/** The surfaces known to draw an Svg. Any other, a new one included, gets the coloured rows. */
const PICTURE_SURFACES: ReadonlySet<string> = new Set(['desktop', 'vscode', 'mobile'])

type Paths = { root: string; projectRoot: string; home: string; files: Record<'user' | 'project' | 'local', string> }

/**
 * A change to Breadboard's own store that goes with a file edit. Deltas are
 * semantic (add this row, set this profile), not whole-value snapshots, so
 * undoing one never wipes out changes made since in another project.
 */
type StoreDelta =
  | { kind: 'park'; row: SnapshotParked }
  | { kind: 'unpark'; row: SnapshotParked }
  | { kind: 'profile'; key: string; id: string; before: SnapshotApplied | null; after: SnapshotApplied | null }
  | { kind: 'playing'; key: string; id: string; before: PlayRecord | null; after: PlayRecord | null }

/**
 * One undoable edit. It records what Breadboard did (the rules or hook it
 * added or removed), never the file's text, so nothing else in your settings
 * (an env key, a token) is copied into the store. Undo inverts it against the
 * file as it is now, which keeps edits made since.
 */
type JournalEntry = {
  at: number
  path: string
  label: string
  op: UndoOp | HooksOp
  store?: StoreDelta[]
}

type Edit = { next: Record<string, unknown>; op: UndoOp | HooksOp; store?: StoreDelta[] }

const isHooksOp = (op: UndoOp | HooksOp): op is HooksOp => op.kind === 'add-hooks' || op.kind === 'remove-hooks'

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

async function applyDelta($: $T, d: StoreDelta, isUndo: boolean): Promise<void> {
  if (d.kind === 'park' || d.kind === 'unpark') {
    const adding = (d.kind === 'park') !== isUndo
    const list = ((await $.store.get('parked')) as SnapshotParked[] | undefined) ?? []
    const without = Array.isArray(list) ? list.filter(x => x?.parkId !== d.row.parkId) : []
    await $.store.set('parked', adding ? [...without, d.row] : without)
    return
  }
  const value = isUndo ? d.before : d.after
  const all = { ...(((await $.store.get(d.key)) as Record<string, unknown> | undefined) ?? {}) }
  if (value) all[d.id] = value
  else delete all[d.id]
  await $.store.set(d.key, all)
}

async function resolvePaths($: $T): Promise<Paths> {
  if (paths) return paths
  const root = await $.session.root()
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? ''
  const configDir = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${home}/.claude`
  let projectRoot = root
  try {
    const git = await $.process.run(['git', 'rev-parse', '--show-toplevel'], { cwd: root, timeoutMs: 5000 })
    const top = git.stdout.trim()
    // Claude Code keeps the local file at the repository root, except when that root is your home folder.
    if (git.exitCode === 0 && top && top !== home) projectRoot = top
  } catch {
    // not a git repository
  }
  paths = {
    root,
    projectRoot,
    home,
    files: {
      user: `${configDir}/settings.json`,
      project: `${root}/.claude/settings.json`,
      local: `${projectRoot}/.claude/settings.local.json`,
    },
  }
  return paths
}

/** Breadboard only ever writes the three settings files of this session. */
function isSettingsPath(p: Paths, path: string): boolean {
  return path === p.files.user || path === p.files.project || path === p.files.local
}

type JsonFile = { exists: boolean; version: number | null; text: string; json: Record<string, unknown>; isBroken: boolean }

async function readJsonFile($: $T, path: string): Promise<JsonFile> {
  const stat = await $.fs.stat(path).catch(() => null)
  if (!stat) return { exists: false, version: 0, text: '', json: {}, isBroken: false }
  const text = await $.fs.read(path)
  const version = typeof stat.version === 'number' ? stat.version : null
  try {
    const parsed: unknown = text.trim() ? JSON.parse(text) : {}
    const isObject = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
    return { exists: true, version, text, json: isObject ? (parsed as Record<string, unknown>) : {}, isBroken: !isObject }
  } catch {
    return { exists: true, version, text, json: {}, isBroken: true }
  }
}

function journalKey(p: Paths): string {
  return `journal:${p.projectRoot}`
}

function sourceOf(p: Paths, path: string): 'user' | 'project' | 'local' | null {
  return path === p.files.user ? 'user' : path === p.files.project ? 'project' : path === p.files.local ? 'local' : null
}

/**
 * Change one settings file through `fn`, only if nobody changed it since we
 * read it, and journal what the change did (with any store changes) so it
 * can be undone. `fn` returns null when there is nothing to change.
 */
async function editFile(
  $: $T,
  path: string,
  label: string,
  fn: (json: Record<string, unknown>) => Edit | null,
): Promise<{ ok: boolean; message: string }> {
  const p = await resolvePaths($)
  if (!isSettingsPath(p, path)) return { ok: false, message: `Refused: ${path} is not one of this session's settings files.` }
  const file = await readJsonFile($, path)
  if (file.isBroken) return { ok: false, message: `${path} can't be read (it isn't one JSON object), so Breadboard won't touch it. Fix it by hand first.` }
  if (file.version === null) return { ok: false, message: `Can't tell whether ${path} changed since it was read, so Breadboard won't write it.` }
  const edit = fn(file.json)
  if (edit === null) return { ok: false, message: 'Nothing to change: it may already be gone. Board refreshed.' }
  const store = edit.store ?? []
  const text = `${JSON.stringify(edit.next, null, 2)}\n`
  // Store first (a parked hook is saved before it leaves the file), rolled back if the write fails.
  for (const d of store) await applyDelta($, d, false)
  const written = await $.fs.write(path, text, { ifVersion: file.exists ? file.version : 0 }).catch(() => ({ isSet: false }))
  if (!written.isSet) {
    for (const d of [...store].reverse()) await applyDelta($, d, true)
    return { ok: false, message: 'That file changed while you were looking (or could not be written). Board refreshed: press again.' }
  }
  const key = journalKey(p)
  const journal = ((await $.store.get(key)) as JournalEntry[] | undefined) ?? []
  journal.push({ at: await $.clock.now(), path, label, op: edit.op, store })
  await $.store.set(key, journal.slice(-JOURNAL_MAX))
  return { ok: true, message: `${label}. Claude Code picks this up live; Undo puts it back.` }
}

/**
 * Undo Breadboard's last edit in this project. The entry comes from the store,
 * so it is checked first, and what it would do is judged from the operation
 * itself: anything that loosens or writes a hook waits for `confirmAt`, the
 * entry the person was shown.
 */
async function undoLast($: $T, confirmAt: number | null): Promise<string> {
  const p = await resolvePaths($)
  const key = journalKey(p)
  const journal = ((await $.store.get(key)) as JournalEntry[] | undefined) ?? []
  const last = Array.isArray(journal) ? journal.at(-1) : undefined
  if (!last) return 'Nothing to undo in this project.'
  const source = typeof last.path === 'string' ? sourceOf(p, last.path) : null
  // A loop's pedals are journalled as one op for several hooks; everything else as before.
  const op: UndoOp | HooksOp | null = parseUndoOp(last.op) ?? parseHooksOp(last.op)
  // An entry without a numeric time could never be confirmed, and would jam the list.
  if (!source || !op || typeof last.at !== 'number' || !Number.isFinite(last.at)) {
    await $.store.set(key, journal.slice(0, -1))
    return "Dropped an undo entry that pointed outside this session's settings files or wasn't one Breadboard can read."
  }
  const what = isHooksOp(op) ? describeHooksOp(op) : describeUndo(op)
  if (what.loosens && confirmAt !== last.at) {
    await setPending($, { kind: 'undo', arg: String(last.at), text: `Undo "${last.label}"? That ${what.text} in ${last.path}.` })
    return ''
  }
  const file = await readJsonFile($, last.path)
  if (file.isBroken || file.version === null) return `${last.path} can't be read safely right now, so nothing was undone.`
  const next = isHooksOp(op) ? invertHooksOp(file.json, op) : invertOp(file.json, op, source)
  if (next !== null) {
    const done = await $.fs.write(last.path, `${JSON.stringify(next, null, 2)}\n`, { ifVersion: file.exists ? file.version : 0 }).catch(() => ({ isSet: false }))
    if (!done.isSet) return 'That file changed while undoing. Press Undo again.'
  }
  for (const d of [...(last.store ?? [])].reverse()) await applyDelta($, d, true)
  await $.store.set(key, journal.slice(0, -1))
  return next === null ? `Undone: ${last.label} (the file already had it that way).` : `Undone: ${last.label}.`
}

// ---------------------------------------------------------------------------
// Snapshot: read every layer, lint, and gather what the pane shows
// ---------------------------------------------------------------------------

async function readParked($: $T, p: Paths): Promise<SnapshotParked[]> {
  const raw = (await $.store.get('parked')) as SnapshotParked[] | undefined
  if (!Array.isArray(raw)) return []
  // Untrusted: keep only well-formed rows that point at this session's settings files.
  return raw.filter(
    x => x && typeof x.parkId === 'string' && typeof x.event === 'string' && typeof x.path === 'string' && isSettingsPath(p, x.path) && x.handler && typeof x.handler === 'object',
  )
}

async function readProfiles($: $T, p: Paths): Promise<Snapshot['profiles']> {
  const raw = ((await $.store.get(`profiles:${p.files.local}`)) as Snapshot['profiles'] | undefined) ?? {}
  const out: Snapshot['profiles'] = {}
  for (const [id, a] of Object.entries(raw)) {
    if (!a || !PROFILES.some(x => x.id === id)) continue
    const clean = sanitiseApplied(id, { allow: a.allow ?? [], ask: a.ask ?? [], deny: a.deny ?? [] })
    out[id] = { ...clean, at: Number(a.at) || 0 }
  }
  return out
}

async function buildSnapshot($: $T): Promise<Snapshot> {
  const p = await resolvePaths($)
  const layers: SnapshotLayer[] = []
  for (const source of SOURCES) {
    if (source === 'policy' || source === 'flag') {
      const settings = (await $.settings.read({ source })) as Record<string, unknown>
      if (settings && Object.keys(settings).length > 0) layers.push({ source, settings })
      continue
    }
    const path = p.files[source]
    const file = await readJsonFile($, path)
    if (file.exists) layers.push({ source, path, settings: file.json, isBroken: file.isBroken || undefined })
  }

  // Which hook scripts are missing on disk.
  const missing = new Set<string>()
  for (const item of inventory(layers as Layer[])) {
    if (item.kind !== 'hook' || typeof item.handler.command !== 'string') continue
    const script = hookScriptPath(item.handler.command)
    if (!script) continue
    const real = script
      .replace(/^\$\{?CLAUDE_PROJECT_DIR\}?/, p.root)
      .replace(/^(\$\{HOME\}|\$HOME|~)/, p.home)
    const exists = await $.fs.exists(real).catch(() => true)
    if (!exists) missing.add(script)
  }

  const parked = await readParked($, p)
  const profiles = await readProfiles($, p)
  const localLayer = layers.find(l => l.source === 'local')
  const local = localLayer?.settings ?? {}
  const findings = lint(layers as Layer[], { missingScripts: missing })
  for (const [id, applied] of Object.entries(profiles)) {
    const name = PROFILES.find(x => x.id === id)?.name ?? id
    // A file that can't be read is not a file whose rules are gone: say what is known, and count nothing missing.
    if (localLayer?.isBroken) {
      findings.unshift({
        id: `profile-unreadable:${id}`,
        severity: 'high',
        title: `${name} is on, but settings.local.json can't be read`,
        detail: `Breadboard can't tell which of ${name}'s rules are in it, and won't change the file until it is one JSON object again. Fix it by hand.`,
        itemIds: [],
      })
      continue
    }
    // Judged against everything the profile stands for, including rules that
    // were already there or that another profile added first.
    const gone = missingRules(local, profileRules(id, applied))
    applied.missing = gone
    if (gone.length > 0) {
      findings.unshift({
        id: `profile-missing:${id}`,
        severity: 'high',
        title: `${name} is on, but ${gone.length} of its rules ${gone.length === 1 ? 'is' : 'are'} gone from settings.local.json`,
        detail: `Something removed them since ${name} was applied (an edit, the agent, or another tool): ${gone.slice(0, 4).join(', ')}${gone.length > 4 ? '…' : ''}. Turn ${name} off and on again to put them back.`,
        itemIds: [],
      })
    }
  }
  const loops = await readLoops($)
  const playingRaw = await readPlayingRaw($, p)
  const playing: Record<string, SnapshotPlaying> = {}
  for (const [id, raw] of Object.entries(playingRaw)) {
    const record = sanitisePlayRecord(raw)
    if (record) playing[id] = { ...record, missing: missingPedals(local, record).length }
  }
  findings.push(...loopFindings(layers.find(l => l.source === 'local') as Layer | undefined, playingRaw))
  const counts = ((await $.store.get(`friction:${p.projectRoot}`)) as Record<string, FrictionCount> | undefined) ?? {}
  const allows = inventory(layers as Layer[]).flatMap(i => (i.kind === 'rule' && i.list === 'allow' ? [i.rule] : []))

  return {
    at: await $.clock.now(),
    root: p.root,
    layers,
    findings,
    parked,
    profiles,
    suggestions: suggestions(counts, allows),
    loops,
    playing,
  }
}

// ---------------------------------------------------------------------------
// Loops: saved in Loop Pedal's store (yours, every project); playing per project
// ---------------------------------------------------------------------------

const LOOPS_KEY = 'loops'
const playingKey = (p: Paths): string => `playing:${p.files.local}`

/** Saved loops, each checked again: the store is untrusted. */
async function readLoops($: $T): Promise<SnapshotLoop[]> {
  const raw = await $.store.get(LOOPS_KEY)
  const map = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const out: SnapshotLoop[] = []
  for (const [id, x] of Object.entries(map)) {
    const parsed = parseLoop(x)
    if (parsed && parsed.loop.id === id) out.push({ id, name: parsed.loop.name, pedals: parsed.loop.pedals, dropped: parsed.dropped })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

async function readPlayingRaw($: $T, p: Paths): Promise<Record<string, unknown>> {
  const raw = await $.store.get(playingKey(p))
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

async function refresh($: $T, force = false): Promise<void> {
  const snap = await buildSnapshot($)
  const sig = JSON.stringify([snap.layers, snap.parked, snap.profiles, snap.suggestions, snap.findings.map(f => f.id), snap.loops, snap.playing])
  if (!force && sig === signature) return
  signature = sig
  await update($, snapAtom, () => snap)
}

function itemsOf(snap: Snapshot | null): Item[] {
  return snap ? inventory(snap.layers as Layer[]) : []
}

function hookText(h: { event: string; matcher: string; handler: Record<string, unknown> }): string {
  const what = String(h.handler.command ?? h.handler.url ?? h.handler.prompt ?? h.handler.type ?? '')
  return `${h.event}${h.matcher ? ` [${h.matcher}]` : ''} → ${what}`
}

// ---------------------------------------------------------------------------
// Actions (all called from onPress handlers or commands, never while drawing)
// ---------------------------------------------------------------------------

async function say($: $T, text: string): Promise<void> {
  await update($, noticeAtom, () => text)
}

async function setPending($: $T, pending: Pending | null): Promise<void> {
  await update($, confirmAtom, () => pending)
}

/** Every action starts by clearing any pending confirmation, so a banner can't outlive what it describes. */
async function begin($: $T): Promise<void> {
  await setPending($, null)
}

async function parkHook($: $T, itemId: string, isConfirmed: boolean): Promise<void> {
  if (!isConfirmed) await begin($)
  const snap = await read($, snapAtom)
  const item = itemsOf(snap).find((i): i is HookItem => i.kind === 'hook' && i.id === itemId)
  if (!item) return say($, 'That script is gone already. Board refreshed.')
  if (!EDITABLE.has(item.source)) return say($, `${SOURCE_LABEL[item.source].split(' (')[0]} is locked, so Breadboard can't change it.`)
  if (!isConfirmed) {
    const gate = isGateHook(item) ? ' It is a gate on what Claude does, so parking it turns that check off.' : ''
    await setPending($, { kind: 'park', arg: itemId, text: `Switch this script off in ${SOURCE_LABEL[item.source].split(' (')[0]}? Breadboard keeps a copy so you can switch it back on. ${hookText(item)}.${gate}` })
    return say($, '')
  }
  const p = await resolvePaths($)
  const path = p.files[item.source as 'user' | 'project' | 'local']
  const now = await $.clock.now()
  const row: SnapshotParked = {
    parkId: `${now}|${path}|${item.id}`,
    path,
    id: item.id,
    source: item.source,
    event: item.event,
    matcher: item.matcher,
    handler: item.handler as Record<string, unknown>,
    parkedAt: now,
  }
  const hook = { event: item.event, matcher: item.matcher, handler: item.handler }
  // The parked row is saved with the file edit, as one journalled change, so nothing is lost if either fails.
  const { message } = await editFile($, path, `Parked ${item.event} hook from ${SOURCE_LABEL[item.source].split(' (')[0]}`, json => {
    const next = removeHook(json, item)
    return next && { next, op: { kind: 'remove-hook', hook }, store: [{ kind: 'park', row }] }
  })
  await refresh($, true)
  await say($, message)
}

async function unparkHook($: $T, parkId: string, isConfirmed: boolean): Promise<void> {
  if (!isConfirmed) await begin($)
  const p = await resolvePaths($)
  const parked = await readParked($, p)
  const hook = parked.find(x => x.parkId === parkId)
  if (!hook) return say($, 'That script is already back on.')
  if (!isConfirmed) {
    await setPending($, { kind: 'restore', arg: parkId, text: `Switch this script back on in ${hook.path}? It will run with your permissions: ${hookText(hook)}` })
    return say($, '')
  }
  const handler = hook.handler as HookItem['handler']
  const { message } = await editFile($, hook.path, `Restored ${hook.event} hook`, json => ({
    next: restoreHook(json, { ...hook, handler }),
    op: { kind: 'add-hook', hook: { event: hook.event, matcher: hook.matcher, handler } },
    store: [{ kind: 'unpark', row: hook }],
  }))
  await refresh($, true)
  await say($, message)
}

/** Removing an allow rule only ever tightens, so it needs no confirmation. */
async function dropAllowRule($: $T, itemId: string): Promise<void> {
  await begin($)
  const item = itemsOf(await read($, snapAtom)).find(i => i.kind === 'rule' && i.id === itemId)
  if (!item || item.kind !== 'rule' || item.list !== 'allow') return say($, 'That rule is gone already.')
  if (!EDITABLE.has(item.source)) return say($, `${SOURCE_LABEL[item.source].split(' (')[0]} is locked, so Breadboard can't change it.`)
  const p = await resolvePaths($)
  const { message } = await editFile($, p.files[item.source as 'user' | 'project' | 'local'], `Removed allow rule ${item.rule}`, json => {
    const next = removeRule(json, 'allow', item.rule)
    return next && { next, op: { kind: 'remove-rules', rules: { allow: [item.rule], ask: [], deny: [] } } }
  })
  await refresh($, true)
  await say($, message)
}

const LISTS = ['allow', 'ask', 'deny'] as const
const noRules = (): Applied => ({ allow: [], ask: [], deny: [] })
const countRules = (a: Applied) => a.allow.length + a.ask.length + a.deny.length

/** Store changes made without a file edit (nothing in the file needed to change). */
async function applyDeltasNow($: $T, deltas: StoreDelta[]): Promise<void> {
  for (const d of deltas) await applyDelta($, d, false)
}

async function applyProfile($: $T, id: string, pending: Pending | null): Promise<void> {
  if (!pending) await begin($)
  const snap = await read($, snapAtom)
  const p = await resolvePaths($)
  const profile = PROFILES.find(x => x.id === id)
  if (!profile || !snap) return
  // Sprint's rules are frozen at the moment you were asked, not recomputed at confirm time.
  const patch = id === 'sprint' ? { allow: pending?.rules ?? snap.suggestions.flatMap(s => s.rules) } : profile.patch
  const dir = direction(patch)
  if (dir === 'none') return say($, 'Nothing to add yet: Sprint learns from commands you approve again and again.')
  if ((dir === 'loosen' || dir === 'mixed') && !pending) {
    await setPending($, { kind: 'profile', arg: id, rules: patch.allow ?? [], text: `${profile.name} will allow, without asking: ${(patch.allow ?? []).join(', ')}. Apply?` })
    return say($, '')
  }
  const key = `profiles:${p.files.local}`
  const prev = (await readProfiles($, p))[id] ?? null
  const now = await $.clock.now()
  const record = (added: Applied): SnapshotApplied => ({
    allow: [...(prev?.allow ?? []), ...added.allow],
    ask: [...(prev?.ask ?? []), ...added.ask],
    deny: [...(prev?.deny ?? []), ...added.deny],
    at: now,
  })
  const fileNow = await readJsonFile($, p.files.local)
  if (!fileNow.isBroken && countRules(applyPatch(fileNow.json, patch).added) === 0) {
    // Every rule is already in place (yours, or another profile's): it is on, and owns nothing to remove later.
    await applyDeltasNow($, [{ kind: 'profile', key, id, before: prev, after: record(noRules()) }])
    await refresh($, true)
    return say($, `${profile.name} is on. All its rules were already in place.`)
  }
  // What this press wrote, from the file as it was at the press. The card was drawn from an earlier reading.
  let wrote: Applied | null = null
  const { ok, message } = await editFile($, p.files.local, `Applied ${profile.name} to this project`, json => {
    const { next, added } = applyPatch(json, patch)
    if (countRules(added) === 0) return null
    wrote = added
    return { next, op: { kind: 'add-rules', rules: added }, store: [{ kind: 'profile', key, id, before: prev, after: record(added) }] }
  })
  await refresh($, true)
  await say($, ok && wrote ? `Applied ${profile.name} to this project: added ${ruleCounts(wrote)}. Claude Code picks this up live; Undo puts it back.` : message)
}

/**
 * Turn a profile off: remove the rules it added, except rules another active
 * profile stands for. Those stay, and that profile takes them over, so turning
 * it off later removes them.
 */
async function removeProfile($: $T, id: string, isConfirmed: boolean): Promise<void> {
  if (!isConfirmed) await begin($)
  const p = await resolvePaths($)
  const key = `profiles:${p.files.local}`
  const profiles = await readProfiles($, p)
  const applied = profiles[id]
  const profile = PROFILES.find(x => x.id === id)
  if (!applied || !profile) return say($, 'That preset is not on.')
  const others = Object.entries(profiles).filter(([o]) => o !== id)
  const removing = noRules()
  const handover = new Map<string, Applied>()
  for (const list of LISTS) {
    for (const rule of applied[list]) {
      const heir = others.find(([o, a]) => profileRules(o, a)[list].includes(rule))
      if (!heir) {
        removing[list].push(rule)
        continue
      }
      const got = handover.get(heir[0]) ?? noRules()
      got[list].push(rule)
      handover.set(heir[0], got)
    }
  }
  const deltas: StoreDelta[] = [{ kind: 'profile', key, id, before: applied, after: null }]
  for (const [o, got] of handover) {
    const a = profiles[o]!
    deltas.push({ kind: 'profile', key, id: o, before: a, after: { ...a, allow: [...a.allow, ...got.allow], ask: [...a.ask, ...got.ask], deny: [...a.deny, ...got.deny] } })
  }
  const loosening = [...removing.deny.map(r => `deny ${r}`), ...removing.ask.map(r => `ask ${r}`)]
  if (loosening.length > 0 && !isConfirmed) {
    await setPending($, { kind: 'unprofile', arg: id, text: `Turn ${profile.name} off? Claude will stop asking or being blocked for ${loosening.length} rule(s): ${loosening.slice(0, 5).join(', ')}${loosening.length > 5 ? '…' : ''}.` })
    return say($, '')
  }
  const kept = [...handover.keys()].map(o => PROFILES.find(x => x.id === o)?.name ?? o)
  const keptNote = kept.length ? ` Rules ${kept.join(' and ')} also needs stay in place.` : ''
  const fileNow = await readJsonFile($, p.files.local)
  const present = (json: Record<string, unknown>): Applied => {
    const perms = (json.permissions ?? {}) as Record<string, unknown>
    const out = noRules()
    for (const list of LISTS) {
      const cur = Array.isArray(perms[list]) ? (perms[list] as unknown[]) : []
      out[list] = removing[list].filter(r => cur.includes(r))
    }
    return out
  }
  if (fileNow.isBroken || countRules(present(fileNow.json)) === 0) {
    await applyDeltasNow($, deltas)
    await refresh($, true)
    return say($, `Turned ${profile.name} off.${keptNote}`)
  }
  const { message } = await editFile($, p.files.local, `Turned ${profile.name} off`, json => {
    const gone = present(json)
    if (countRules(gone) === 0) return null
    return { next: revertPatch(json, gone), op: { kind: 'remove-rules', rules: gone }, store: deltas }
  })
  await refresh($, true)
  await say($, `${message}${keptNote}`)
}

async function allowSuggestion($: $T, prefix: string, pending: Pending | null): Promise<void> {
  if (!pending) await begin($)
  const snap = await read($, snapAtom)
  const s = snap?.suggestions.find(x => x.prefix === prefix)
  const rules = pending?.rules ?? s?.rules
  if (!rules || rules.length === 0) return say($, 'That suggestion is gone.')
  // Re-check at the last moment: a suggestion must never be a risky rule, whatever the store says.
  if (rules.some(r => classifyRule(r).risk === 'risky' || classifyRule(r).risk === 'never')) return say($, 'Refused: that rule would let through risky commands.')
  if (!pending) {
    await setPending($, {
      kind: 'allow',
      arg: prefix,
      rules,
      text: `Allow ${rules.join(' and ')} in this project? Claude will run it without asking${s?.risk === 'runs-code' ? ", and it runs your project's code, which Claude may have edited" : ''}.`,
    })
    return say($, '')
  }
  const p = await resolvePaths($)
  const { message } = await editFile($, p.files.local, `Allowed ${prefix} in this project`, json => {
    const { next, added } = applyPatch(json, { allow: rules })
    return countRules(added) === 0 ? null : { next, op: { kind: 'add-rules', rules: added } }
  })
  await refresh($, true)
  await say($, message)
}

// ---------------------------------------------------------------------------
// Phone: Remote Control without typing commands
// ---------------------------------------------------------------------------

const PHONE_LABEL: Record<PhoneKey, string> = {
  remoteControlAtStartup: 'Connect every new terminal session to my phone',
  inputNeededNotifEnabled: 'Push to my phone when Claude needs an answer',
}

/**
 * Turn one of the two Remote Control switches on or off in your user settings.
 * Turning auto-connect on opens your sessions to your phone, so it asks first;
 * everything else here is one press.
 */
async function setPhoneKey($: $T, key: PhoneKey, value: boolean, isConfirmed: boolean): Promise<void> {
  if (!isConfirmed) await begin($)
  const p = await resolvePaths($)
  if (key === 'remoteControlAtStartup' && value && !isConfirmed) {
    await setPending($, {
      kind: 'phone-auto',
      arg: key,
      text: `Connect every new terminal session to your phone? Sets remoteControlAtStartup to true in ${p.files.user}, so sessions you start in a terminal can be seen and steered from the Claude app on any device signed in to your account.`,
    })
    return say($, '')
  }
  const { message } = await editFile($, p.files.user, `${PHONE_LABEL[key]}: ${value ? 'on' : 'off'}`, json => {
    const before = typeof json[key] === 'boolean' ? (json[key] as boolean) : null
    if (before === value) return null
    return { next: setKey(json, key, value), op: { kind: 'set-key', key, before, after: value } }
  })
  await refresh($, true)
  await say($, message)
}

/**
 * Start Remote Control for this session: the same as typing /remote-control.
 * The command is fixed here, never taken from the store or a pending value.
 */
async function connectPhone($: $T, isConfirmed: boolean): Promise<void> {
  if (!isConfirmed) {
    await begin($)
    await setPending($, {
      kind: 'phone-connect',
      arg: 'remote-control',
      text: 'Connect this session to your phone? It runs /remote-control for you, so this session can be seen and steered from the Claude app on any device signed in to your account.',
    })
    return say($, '')
  }
  await say($, 'Starting Remote Control… the link and QR code appear in the conversation.')
  try {
    await $.command.run({ command: 'remote-control' })
    await say($, 'Remote Control started. Open the Claude app on your phone to see this session.')
  } catch (error) {
    await say($, `Couldn't start Remote Control from here: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Open the board from a button. Where no pane can be drawn, show the lint summary instead. */
async function openBoard($: $T): Promise<void> {
  await refresh($, true)
  const opened = await $.ui.open({ id: PANE, title: 'Loop Pedal', focus: true })
  if (opened.isPlaced) await toTop($)
  if (!opened.isPlaced) {
    const snap = await read($, snapAtom)
    $.ui.toast(snap ? lintText(snap).split('\n')[0] : 'Breadboard: no snapshot yet.')
  }
}

async function pressUndo($: $T): Promise<void> {
  await begin($)
  const message = await undoLast($, null)
  await refresh($, true)
  if (message) await say($, message)
}

async function confirmPending($: $T): Promise<void> {
  const pending = await read($, confirmAtom)
  await setPending($, null)
  if (!pending) return
  if (pending.kind === 'park') return parkHook($, pending.arg, true)
  if (pending.kind === 'restore') return unparkHook($, pending.arg, true)
  if (pending.kind === 'profile') return applyProfile($, pending.arg, pending)
  if (pending.kind === 'unprofile') return removeProfile($, pending.arg, true)
  if (pending.kind === 'allow') return allowSuggestion($, pending.arg, pending)
  if (pending.kind === 'phone-auto') return setPhoneKey($, 'remoteControlAtStartup', true, true)
  if (pending.kind === 'phone-connect') return connectPhone($, true)
  if (pending.kind === 'loop-play') return playSavedLoop($, pending.arg, pending)
  if (pending.kind === 'undo') {
    // Confirms only the entry that was shown; if the undo list moved on, it asks again.
    const message = await undoLast($, Number(pending.arg))
    if (message) await say($, message)
    await refresh($, true)
  }
}

async function cancelPending($: $T): Promise<void> {
  await setPending($, null)
  await say($, 'Cancelled. Nothing changed.')
}

// ---------------------------------------------------------------------------
// Loop actions: record, keep pedals, save, play, stop
// ---------------------------------------------------------------------------

/** The kinds of pedal the Add field can make, in the person's words. */
const ADD_KINDS: readonly { value: string; label: string; kind: 'run' | 'remind'; beat: SnapshotPedal['beat']; placeholder: string }[] = [
  { value: 'run:after-edit', label: 'After Claude edits a file: run a command', kind: 'run', beat: 'after-edit', placeholder: 'e.g. npm run lint' },
  { value: 'run:finish', label: 'When Claude finishes: run a command', kind: 'run', beat: 'finish', placeholder: 'e.g. npm test' },
  { value: 'run:start', label: 'When a session starts: run a command', kind: 'run', beat: 'start', placeholder: 'e.g. git status' },
  { value: 'remind:prompt', label: 'When you send a message: remind Claude', kind: 'remind', beat: 'prompt', placeholder: 'e.g. Use pnpm, not npm' },
  { value: 'remind:start', label: 'When a session starts: remind Claude', kind: 'remind', beat: 'start', placeholder: 'e.g. Tests live in tests/' },
]

const MAX_STEPS = 300

async function startRecording($: $T): Promise<void> {
  await begin($)
  await update($, draftAtom, () => null)
  await update($, recordingAtom, () => ({ on: true, turn: 1, steps: [] }))
  await say($, 'Recording. Work with Claude as usual, then press Stop recording.')
}

async function stopRecording($: $T): Promise<void> {
  await begin($)
  const rec = await read($, recordingAtom)
  await update($, recordingAtom, () => ({ on: false, turn: 0, steps: [] }))
  const { suggestions: found, skipped } = suggestPedals(rec.steps.map(({ id: _id, ...step }) => step))
  // Every suggestion starts un-kept: a recorded command becomes a pedal only if you keep it.
  await update($, draftAtom, () => ({ pedals: found.map(s => ({ pedal: s.pedal, reason: s.reason, keep: false })), skipped: skipped.length, add: 'run:after-edit' }))
  await say($, found.length ? `Found ${plural(found.length, 'pedal')} you could keep. Nothing is saved until you name the loop.` : 'Nothing to suggest from that recording. You can still add pedals by hand.')
}

async function newDraft($: $T): Promise<void> {
  await begin($)
  await update($, draftAtom, () => ({ pedals: [], skipped: 0, add: 'run:after-edit' }))
}

async function discardDraft($: $T): Promise<void> {
  await begin($)
  await update($, draftAtom, () => null)
  await say($, 'Draft discarded. Nothing was saved.')
}

async function toggleKeep($: $T, index: number): Promise<void> {
  await begin($)
  await update($, draftAtom, d => (d ? { ...d, pedals: d.pedals.map((x, i) => (i === index ? { ...x, keep: !x.keep } : x)) } : d))
}

async function setDraftKind($: $T, value: string): Promise<void> {
  if (!ADD_KINDS.some(k => k.value === value)) return
  await update($, draftAtom, d => (d ? { ...d, add: value } : d))
}

async function addDraftPedal($: $T, text: string): Promise<void> {
  await begin($)
  const draft = await read($, draftAtom)
  const kind = ADD_KINDS.find(k => k.value === draft?.add) ?? ADD_KINDS[0]!
  if (!draft) return
  const raw = kind.kind === 'run' ? { kind: 'run', beat: kind.beat, command: text } : { kind: 'remind', beat: kind.beat, note: text }
  const checked = checkPedal(raw)
  if ('reason' in checked) return say($, `Can't add that pedal: ${checked.reason}`)
  await update($, draftAtom, d => (d ? { ...d, pedals: [...d.pedals, { pedal: checked.pedal, reason: 'added by you', keep: true }] } : d))
  await say($, '')
  // Keep the cursor in the Add field, so the next pedal can be typed straight away.
  await $.ui.focus({ requestId: PANE, key: 'draft-add' }).catch(() => undefined)
}

async function saveDraft($: $T, rawName: string): Promise<void> {
  await begin($)
  const draft = await read($, draftAtom)
  if (!draft) return
  const name = checkName(rawName)
  if (!name) return say($, 'Give the loop a name: letters, digits and spaces, up to 40 characters.')
  const pedals = draft.pedals.filter(x => x.keep).map(x => x.pedal)
  if (pedals.length === 0) return say($, 'Keep at least one pedal first.')
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'loop'
  const id = `${slug}-${(await $.clock.now()).toString(36).slice(-6)}`
  const parsed = parseLoop({ id, name, pedals })
  if (!parsed || parsed.loop.pedals.length === 0) return say($, `Couldn't save that loop: ${parsed?.dropped.join('; ') || 'its pedals did not pass the checks'}.`)
  const all = { ...(((await $.store.get(LOOPS_KEY)) as Record<string, unknown> | undefined) ?? {}) }
  all[id] = parsed.loop
  await $.store.set(LOOPS_KEY, all)
  await update($, draftAtom, () => null)
  await refresh($, true)
  await say($, `Saved "${name}" with ${plural(parsed.loop.pedals.length, 'pedal')}. Press Play to put it in this project.`)
}

async function deleteLoop($: $T, id: string): Promise<void> {
  await begin($)
  const p = await resolvePaths($)
  if ((await readPlayingRaw($, p))[id]) return say($, 'Stop that loop first.')
  const all = { ...(((await $.store.get(LOOPS_KEY)) as Record<string, unknown> | undefined) ?? {}) }
  delete all[id]
  await $.store.set(LOOPS_KEY, all)
  await refresh($, true)
  await say($, 'Loop deleted. Nothing in your settings changed.')
}

const hookWords = (h: { event: string; matcher: string; handler: { command: string } }): string => `${h.event}${h.matcher ? ` [${h.matcher}]` : ''} → ${h.handler.command}`

/**
 * Play a saved loop: write its pedals into this project's private settings
 * file. Pedals are scripts that run with your permissions, so this always
 * asks first, naming every command in full; the confirm plays exactly what
 * it showed, and refuses if the loop changed in between.
 */
async function playSavedLoop($: $T, id: string, pending: Pending | null): Promise<void> {
  if (!pending) await begin($)
  const p = await resolvePaths($)
  const raw = (((await $.store.get(LOOPS_KEY)) as Record<string, unknown> | undefined) ?? {})[id]
  const checked = loopHooks(raw)
  const name = parseLoop(raw)?.loop.name ?? id
  if (!checked || checked.hooks.length === 0) return say($, 'That loop has no pedals Loop Pedal can play.')
  const shown = checked.hooks.map(hookWords)
  if (!pending) {
    const left = checked.dropped.length ? ` Left out: ${checked.dropped.join('; ')}.` : ''
    await setPending($, {
      kind: 'loop-play',
      arg: id,
      rules: shown,
      text: `Play "${name}" in this project? It writes ${plural(shown.length, 'pedal')} into ${p.files.local}. Each is a script that runs with your permissions: ${shown.join('; ')}.${left}`,
    })
    return say($, '')
  }
  if (JSON.stringify(shown) !== JSON.stringify(pending.rules ?? [])) return say($, 'That loop changed since you were shown it. Press Play again to see it as it is now.')
  const key = playingKey(p)
  if ((await readPlayingRaw($, p))[id]) return say($, `"${name}" is already playing here.`)
  const now = await $.clock.now()
  const fileNow = await readJsonFile($, p.files.local)
  const trial = fileNow.isBroken ? null : playLoop(fileNow.json, raw, now)
  if (trial && trial.added.length === 0) {
    // Every pedal is already in the file: it plays, and owns nothing to remove later.
    await applyDeltasNow($, [{ kind: 'playing', key, id, before: null, after: trial.record }])
    await refresh($, true)
    return say($, `"${name}" is playing. All its pedals were already in place.`)
  }
  const { message } = await editFile($, p.files.local, `Played loop "${name}"`, json => {
    const r = playLoop(json, raw, now)
    if (!r || r.added.length === 0) return null
    return { next: r.next, op: { kind: 'add-hooks', hooks: r.added }, store: [{ kind: 'playing', key, id, before: null, after: r.record }] }
  })
  await refresh($, true)
  await say($, message)
}

/**
 * Stop a playing loop: take out the pedals it wrote, except ones another
 * playing loop also stands for. Those stay, and that loop takes them over.
 */
async function stopPlayingLoop($: $T, id: string): Promise<void> {
  await begin($)
  const p = await resolvePaths($)
  const key = playingKey(p)
  const all = await readPlayingRaw($, p)
  const record = sanitisePlayRecord(all[id])
  if (!record) return say($, 'That loop is not playing here.')
  const others = Object.fromEntries(Object.entries(all).filter(([k]) => k !== id))
  const plan = (json: Record<string, unknown>) => {
    const r = stopLoop(json, record, others)
    if (!r) return null
    const deltas: StoreDelta[] = [{ kind: 'playing', key, id, before: record, after: null }]
    for (const k of r.kept) {
      if (!k.handTo) continue
      const other = sanitisePlayRecord(others[k.handTo])
      const pedal = pedalOfHook(k.hook)
      if (!other || !pedal) continue
      const after = { ...other, added: [...other.added, pedal] }
      deltas.push({ kind: 'playing', key, id: k.handTo, before: other, after })
      others[k.handTo] = after
    }
    return { r, deltas }
  }
  const fileNow = await readJsonFile($, p.files.local)
  const trial = fileNow.isBroken ? null : plan(fileNow.json)
  if (!trial) return say($, `${p.files.local} can't be read safely right now, so nothing changed.`)
  if (trial.r.removed.length === 0) {
    await applyDeltasNow($, trial.deltas)
    await refresh($, true)
    return say($, `Stopped "${record.name}". It had nothing of its own to take out of the file.`)
  }
  const { message } = await editFile($, p.files.local, `Stopped loop "${record.name}"`, json => {
    const again = plan(json)
    if (!again || again.r.removed.length === 0) return null
    return { next: again.r.next, op: { kind: 'remove-hooks', hooks: again.r.removed }, store: again.deltas }
  })
  await refresh($, true)
  await say($, message)
}

/** While recording, note each tool call Claude makes. Session state only; never written to a file. */
async function recordStep($: $T, step: Recording['steps'][number]): Promise<void> {
  try {
    await update($, recordingAtom, r => (r.on && r.steps.length < MAX_STEPS ? { ...r, steps: [...r.steps, { ...step, turn: r.turn }] } : r))
  } catch {
    // best effort
  }
}

async function recordStepOutcome($: $T, id: string, outcome: 'ran' | 'refused'): Promise<void> {
  try {
    await update($, recordingAtom, r => (r.on ? { ...r, steps: r.steps.map(s => (s.id === id ? { ...s, outcome } : s)) } : r))
  } catch {
    // best effort
  }
}

async function askMechanic($: $T, question: string): Promise<string> {
  const q = question.trim()
  if (!q) return ''
  await update($, mechanicAtom, () => ({ status: 'thinking', question: q, answer: '' }))
  await refresh($)
  const snap = await read($, snapAtom)
  const acts = await read($, activityAtom)
  const brief = snap ? briefing(snap.layers as Layer[], snap.findings, acts) : '(no snapshot)'
  try {
    const result = await $.model.complete({
      model: 'haiku',
      system: MECHANIC_SYSTEM,
      prompt: `<briefing>\n${brief}\n</briefing>\n\nThe person asks: ${redact(q)}`,
      maxTokens: 900,
    })
    const answer = result.isAnswered ? result.text : `The helper couldn't answer (${result.reason}).`
    await update($, mechanicAtom, () => ({ status: result.isAnswered ? 'done' : 'error', question: q, answer }))
    return answer
  } catch (error) {
    const answer = `The helper couldn't reach a model: ${error instanceof Error ? error.message : String(error)}`
    await update($, mechanicAtom, () => ({ status: 'error', question: q, answer }))
    return answer
  }
}

// ---------------------------------------------------------------------------
// Activity: watch decisions, never change them
// ---------------------------------------------------------------------------

/** Move the live beat. Best effort: drawing must never get in the way of a tool call. */
async function setLive($: $T, fn: (live: Live) => Live): Promise<void> {
  try {
    await update($, liveAtom, fn)
  } catch {
    // the loop view is a picture; a missed beat is fine
  }
}

async function recordDecision($: $T, row: ActivityRow): Promise<void> {
  await update($, activityAtom, list => [...list, row].slice(-ACTIVITY_MAX))
}

async function recordOutcome($: $T, id: string, outcome: 'ran' | 'refused'): Promise<void> {
  const list = await read($, activityAtom)
  const row = list.find(r => r.id === id && r.decision === 'ask' && !r.outcome)
  if (!row) return
  const done = { ...row, outcome }
  await update($, activityAtom, rows => rows.map(r => (r.id === id ? done : r)))
  const p = await resolvePaths($)
  const key = `friction:${p.projectRoot}`
  const counts = ((await $.store.get(key)) as Record<string, FrictionCount> | undefined) ?? {}
  await $.store.set(key, countFriction(counts, done))
}

/** A call that was let through, or that you said yes to, and then came back refused: it is not one that ran. */
async function markStopped($: $T, id: string): Promise<void> {
  await update($, activityAtom, rows => rows.map(r => (r.id === id && didRun(r) ? { ...r, stopped: true } : r)))
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------
//
// How the board talks:
// - Every tab opens with one line saying what it is for.
// - Plain names first, with the real term once in brackets ("Blocked (deny)"),
//   because that is the word you will meet in the files.
// - The Settings tab shows every rule and command exactly as written; the
//   other tabs say in plain words what they cause. Presets and History also
//   show rules as written.
// - Colours are Claude Code's own theme keys (claude, success, warning,
//   error, suggestion), so the board looks like part of the app in the
//   terminal and in the Desktop app.
// - One column throughout, so it reads in a 38-column side panel.

function cut(text: string, width: number): string {
  return text.length > width ? `${text.slice(0, Math.max(8, width - 1))}…` : text
}

/** The two places on the top bar, plus Ask. Breadboard's own tabs show only inside it. */
const TOP_TABS: readonly [string, BoardTab, string][] = [
  ['tab-session', 'session', 'This session'],
  ['tab-changes', 'changes', 'Change it'],
  ['tab-loop', 'loop', 'Loop'],
  ['tab-breadboard', 'home', 'Breadboard'],
  ['tab-mechanic', 'mechanic', 'Ask'],
]
const BOARD_TABS: readonly BoardTab[] = ['home', 'board', 'lint', 'activity', 'profiles']

const TAB_LABEL: Record<BoardTab, string> = {
  changes: 'Change it',
  session: 'This session',
  loop: 'Loop',
  home: 'Overview',
  board: 'Settings',
  lint: 'To check',
  activity: 'History',
  profiles: 'Presets',
  mechanic: 'Ask',
}

const TAB_LEAD: Record<BoardTab, string> = {
  changes: 'Ways to change how this session works, by the step they act on. Each says what it does, what it writes (some write nothing), its effect, its risk and how to undo it.',
  session: 'What Claude Code did with each message you sent in this session, step by step: each tool Claude asked to use, what decided whether it ran (a rule, a script, a setting or the mode), and what happened.',
  loop: 'The loop Claude runs every time you send a message, with the pedals (scripts) set to run on each beat. Change the pedals in Breadboard.',
  home: 'What your setup lets Claude do, how one action gets decided, and where to go next.',
  board: 'Every settings file Claude Code reads for this project, highest first, with each rule sorted by what it does.',
  lint: 'Settings that look risky, contradict each other or are broken. Each one says why it matters, and some have a one-press fix.',
  activity: 'Each time Claude tried to use a tool in this session: what happened, and the rule or script that decided it.',
  profiles: "Ready-made sets of rules for this project. Turning one off takes out only what it added.",
  mechanic: "Ask a question about your setup. The helper reads this board and the history, with secrets hidden, and can't change anything.",
}

/** The few words every tab opens with. The full sentence in TAB_LEAD shows when Explain is on. */
const TAB_SHORT: Record<BoardTab, string> = {
  changes: 'Ways to change this session, with their effects and risks.',
  session: 'What Claude Code did with your messages, step by step.',
  loop: "Claude's loop, and the pedals on each beat.",
  home: 'Your setup at a glance.',
  board: 'Every settings file, highest first.',
  lint: 'Settings worth a second look.',
  activity: 'What happened to each tool call.',
  profiles: 'Ready-made rule sets for this project.',
  mechanic: 'Ask about your setup.',
}

/** A picture where the surface draws one, in its own box so it scales to the panel. */
function Picture(els: Els, key: string, source: string, alt: string) {
  if (!drawsPictures || !('Svg' in els)) return null
  const { Box, Svg } = els
  return (
    <Box key={key} flexDirection="column" marginTop={1}>
      <Svg key={`${key}-svg`} source={source} alt={alt} />
    </Box>
  )
}

// Severity words for the To check tab.
const SEV_WORD = { high: 'Risky', warn: 'Worth a look', info: 'For your information' } as const
const SEV_COLOR = { high: 'error', warn: 'warning', info: 'suggestion' } as const
const SEV_MARK = { high: '■', warn: '▲', info: '●' } as const

type ListName = 'allow' | 'ask' | 'deny'
/** A rule, the list it is in, and the settings file it comes from (which decides where a /path starts). */
type EffectRule = { list: ListName; rule: string; source?: Source }
const LIST_WORD: Record<ListName, string> = { allow: 'Runs without asking', ask: 'Asks you first', deny: 'Blocked' }
const LIST_COLOR: Record<ListName, string> = { allow: 'success', ask: 'warning', deny: 'error' }
const LIST_MARK: Record<ListName, string> = { allow: '✓', ask: '?', deny: '✕' }
const OUTCOME_WORD: Record<ListName, string> = { allow: 'Not asked', ask: 'Asked you', deny: 'Blocked' }
/** How the calls were decided, for a count. A call you were asked about and approved also ran, so the first is not "ran". */
const TALLY_WORD: Record<ListName, string> = { allow: 'not asked', ask: 'asked you', deny: 'blocked' }

/** What an allow rule lets through, said as a warning. */
const ALLOW_TAG: Record<string, string> = {
  'runs-code': 'runs project code',
  risky: 'risky',
  never: 'lets almost anything run',
}

/** Hook events in plain words; anything else shows its own name. */
const EVENT_WORD: Record<string, string> = {
  PreToolUse: 'Before a tool runs',
  PostToolUse: 'After a tool runs',
  PostToolUseFailure: 'After a tool fails',
  UserPromptSubmit: 'When you send a message',
  SessionStart: 'When a session starts',
  SessionEnd: 'When a session ends',
  Stop: 'When Claude finishes a turn',
  SubagentStop: 'When a helper agent finishes',
  Notification: 'When Claude sends a notification',
  PreCompact: 'Before the conversation is shortened',
  PermissionRequest: 'When Claude asks for permission',
}

/** Situations, in the person's words, and the preset each one points to. */
const PRESET_GUIDE: Record<string, { when: string; how: string; why: string }> = {
  careful: {
    when: 'the code is unfamiliar, or secrets and live systems are close by',
    how: 'more often',
    why: 'Anything risky asks first, and secret files are blocked.',
  },
  away: {
    when: "you're stepping away and want Claude to keep working safely",
    how: 'more often',
    why: 'Risky actions wait for you, or for your phone if Remote Control is on.',
  },
  sprint: {
    when: "you're at the keyboard and keep approving the same safe commands",
    how: 'less often',
    why: 'It allows only commands you already approved 3 or more times.',
  },
}

const sentence = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`

const GOALS: readonly [string, BoardTab, string][] = [
  ['Claude keeps getting stopped and you want to know why', 'mechanic', '? Why was Claude stopped'],
  ['Look for risky or broken settings', 'lint', '▲ Find risky settings'],
  ['Stop approving the same command over and over', 'activity', '↻ Stop repeat approvals'],
  ["Step away and keep Claude safe while you're gone", 'profiles', '☾ Step away safely'],
  ['See or change every setting', 'board', '⚙ See every setting'],
]

const WORDS: readonly [string, string][] = [
  ['Tool', 'An action Claude can take: run a command (Bash), edit a file (Edit), read one (Read), fetch a web page (WebFetch).'],
  ['Rule (permission rule)', 'A pattern such as Bash(npm test *) that matches what Claude tries. Each rule is in one list: allowed, ask first, or blocked.'],
  ['Script on an event (hook)', 'A command your settings run at a set moment, such as before every tool. One that runs before a tool can stop it.'],
  ['Settings file', 'A JSON file Claude Code reads. Several apply at once; see "Which file wins" above.'],
  ['Mode (permission mode)', 'What happens when no rule matches. Manual asks you; other modes ask less.'],
  ['Preset', 'A named set of rules Breadboard adds for you, and can take back out.'],
  ['Switch off', 'Breadboard takes a script out of your settings and keeps a copy, so you can switch it back on.'],
]

const plainName = (src: Source): string => SOURCE_LABEL[src].split(' (')[0]!
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
/** Show the top of the pane: the header and tabs, not wherever the last tab was scrolled to. */
const toTop = async ($: $T): Promise<void> => {
  try {
    await $.ui.scroll({ in: PANE, to: 'start' })
  } catch {
    // A surface or build with no scrolling: nothing to move.
  }
}
const goTo = async ($: $T, tab: BoardTab): Promise<void> => {
  await update($, tabAtom, () => tab)
  await toTop($)
}

function TabBar(els: Els, $: $T, tab: BoardTab, snap: Snapshot | null, acts: ActivityRow[]) {
  const { Box, Button } = els
  const toCheck = snap?.findings.filter(f => f.severity !== 'info').length ?? 0
  const inBoard = BOARD_TABS.includes(tab)
  const count: Partial<Record<BoardTab, number>> = { lint: toCheck, activity: acts.length }
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" columnGap={1} flexWrap="wrap">
        {TOP_TABS.map(([key, id, label], i) => {
          const isOn = id === 'home' ? inBoard : tab === id
          const text = `${label}${id === 'home' && toCheck ? ` (${toCheck})` : ''}`
          return <Button key={key} label={isOn ? `▸ ${text}` : text} hotkey={String(i + 1)} dimColor={!isOn} onPress={() => goTo($, id)} />
        })}
      </Box>
      {inBoard ? (
        <Box flexDirection="row" columnGap={1} flexWrap="wrap">
          {BOARD_TABS.map((id, i) => {
            const n = count[id]
            const label = `${TAB_LABEL[id]}${n ? ` (${n})` : ''}`
            return <Button key={`tab-${id}`} label={tab === id ? `• ${label}` : label} hotkey={String((i + TOP_TABS.length + 1) % 10)} dimColor={tab !== id} onPress={() => goTo($, id)} />
          })}
        </Box>
      ) : null}
    </Box>
  )
}

function SectionTitle(els: Els, key: string, text: string) {
  const { Text } = els
  return <Text key={key} bold color="claude">{text}</Text>
}

// --- Loop -----------------------------------------------------------------------

type LoopBeat = 'start' | 'prompt' | 'before' | 'tool' | 'after' | 'finish' | 'other'

/** The beats that can hold pedals, as the drawn loop numbers them. */
const LOOP_BEATS: readonly [LoopBeat, number, string][] = [
  ['start', 0, 'When a session starts'],
  ['prompt', 1, 'You send a message'],
  ['before', 2, 'Before a tool runs'],
  ['tool', 3, 'The tool runs'],
  ['after', 4, 'After a tool runs'],
  ['finish', 5, 'Claude finishes'],
]

/** Where a settings hook sits in the loop. */
const BEAT_OF_EVENT: Record<string, LoopBeat> = {
  SessionStart: 'start',
  UserPromptSubmit: 'prompt',
  PreToolUse: 'before',
  PermissionRequest: 'before',
  PostToolUse: 'after',
  PostToolUseFailure: 'after',
  Stop: 'finish',
}

/**
 * What is known of each tool call that has begun and not yet resolved, by its id.
 *
 * - `allowed`: the engine let it start (tool.run fired). For a call you were asked about, that means the answer was yes.
 * - `answered`: the run came back with a result or an error, not a refusal. A hook beneath this one can
 *   still refuse a call that was let start, or withhold its answer; from here the two look the same.
 * - `subject`: the call as it was checked or let through, which is after any script rewrote it.
 *
 * An id is here from the moment the call begins until its outcome is written, so
 * a turn ending in between leaves it alone.
 */
type OpenCall = { allowed: boolean; answered: boolean; subject?: string }
const openCalls = new Map<string, OpenCall>()

const PHASE_BEAT: Record<Live['phase'], LoopBeat | null> = { idle: null, prompt: 'prompt', before: 'before', tool: 'tool', after: 'after', finish: 'finish' }

/** Whether a recorded call went on to run: let through, or asked and answered yes, and not refused after that. */
const didRun = (r: ActivityRow): boolean => (r.decision === 'allow' || (r.decision === 'ask' && r.outcome === 'ran')) && !r.stopped

/** The history holds this many calls at most; once it is full the counts are of the last so-many, not the session. */
const windowOf = (acts: readonly ActivityRow[]): number | undefined => (acts.length >= ACTIVITY_MAX ? ACTIVITY_MAX : undefined)

/**
 * One line on where Claude is. `max`: the columns it has on a terminal, where
 * it must stay on one row: the tail is shorter, and the tool's own text is
 * what gets cut, so the count always survives.
 */
function liveLine(live: Live, max?: number): string {
  const tail = max === undefined ? ` · ${plural(live.laps, 'tool')} so far this turn` : ` · ${live.laps} done`
  const fit = (before: string, after: string): string => {
    const what = `${live.tool} ${live.subject}`.trim()
    return `${before}${max === undefined ? what : cut(what, max - before.length - after.length)}${after}`
  }
  if (live.phase === 'prompt') return 'Claude is working on your message.'
  if (live.phase === 'before') return live.refused ? fit('', ` was refused${tail}`) : fit('Checking ', tail)
  if (live.phase === 'tool') return fit('Running ', tail)
  if (live.phase === 'after') return fit('', ` finished${tail}`)
  if (live.phase === 'finish') return max === undefined ? `Claude finished after ${plural(live.laps, 'tool')}. Waiting for you.` : `Finished after ${plural(live.laps, 'tool')}.`
  return 'Waiting for your next message.'
}

/** Which playing loop (if any) a hook in this project's private file belongs to. */
function loopOf(hk: HookItem, playing: Record<string, SnapshotPlaying>): { pedal: Pedal; name: string } | null {
  if (hk.source !== 'local') return null
  const pedal = pedalOfHook({ event: hk.event, matcher: hk.matcher, handler: hk.handler })
  if (!pedal) return null
  const key = JSON.stringify(toHook(pedal))
  for (const rec of Object.values(playing)) {
    if (rec.pedals.some(x => { const c = checkPedal(x); return 'pedal' in c && JSON.stringify(toHook(c.pedal)) === key })) return { pedal, name: rec.name }
  }
  return null
}

/**
 * What the rules cause, in plain words: for each list, one line per kind of
 * action with the things it names, and why they matter. A count says how
 * many; this says what happens because of them.
 */
function Effects(els: Els, key: string, rules: readonly EffectRule[], max: number, indent = 0, ctx: { gates?: number; mode?: string } = {}) {
  const { Box, Text } = els
  const groups = groupEffects(rules)
  if (groups.length === 0) return <Text key={key} dimColor>{ctx.gates ? 'No rules. Scripts set before a tool run first; then the mode decides.' : 'No rules, so the mode decides.'}</Text>
  // What a blocking or ask-first rule does not cover, said once for the block, between those lists and the allowed one.
  const caveats = [...new Set(groups.flatMap(g => (g.caveat ? [g.caveat] : [])))].map((c, i) => <Text key={`${key}-caveat-${i}`} dimColor>{`· ${c}`}</Text>)
  return (
    <Box key={key} flexDirection="column" paddingLeft={indent}>
      {(['deny', 'ask', 'caveats', 'allow'] as const).flatMap(list => {
        if (list === 'caveats') return caveats
        const mine = groups.filter(g => g.list === list)
        if (mine.length === 0) return []
        const n = mine.reduce((a, g) => a + g.count, 0)
        return [
          <Text key={`${key}-${list}`} color={LIST_COLOR[list]} bold>{`${LIST_MARK[list]} ${LIST_OUTCOME[list]} · ${n}`}</Text>,
          // Only the mode the files start in is known here, so this is said of that mode, not of now.
          ...(list === 'ask' && ctx.mode === 'dontAsk' ? [<Text key={`${key}-ask-mode`} dimColor>{"  Your files start in Don't ask mode, where these are refused, not asked."}</Text>] : []),
          ...mine.map(g =>
            g.dead || g.carve ? (
              // Rules that decide nothing themselves (never applied, or an exception to the rules before them):
              // still counted above, and shown as written with the reason.
              <Box key={`${key}-${list}-${g.dead ? 'dead' : 'carve'}`} flexDirection="column" paddingLeft={2}>
                <Box flexDirection="row" columnGap={1}>
                  <Text bold color={g.dead ? 'warning' : undefined}>{`${g.verb} · ${g.count}`}</Text>
                  <Box flexShrink={1}>
                    <Text>{firstFew(g.targets, max)}</Text>
                  </Box>
                </Box>
                <Text dimColor>{`→ ${firstFew(g.whys, 3)}`}</Text>
              </Box>
            ) : (
              <Box key={`${key}-${list}-${g.act}-${g.verb}`} flexDirection="column" paddingLeft={2}>
                <Box flexDirection="row" columnGap={1}>
                  <Text bold>{g.verb}</Text>
                  <Box flexShrink={1}>
                    <Text>{firstFew(g.targets, max)}</Text>
                  </Box>
                </Box>
                {g.whys.length ? <Text dimColor>{`→ ${firstFew(g.whys, 3)}`}</Text> : null}
              </Box>
            ),
          ),
        ]
      })}
    </Box>
  )
}

/** Every permission rule in the snapshot, with the list it is in and the file it comes from. */
function rulesOf(snap: Snapshot): EffectRule[] {
  return itemsOf(snap).flatMap(i => (i.kind === 'rule' ? [{ list: i.list, rule: i.rule, source: i.source }] : []))
}

/**
 * Why a script set in the files never runs, in a few words, or undefined when
 * it does. Read from the same findings the To check tab lists, so the two
 * never disagree.
 */
function neverOf(hk: HookItem, findings: Snapshot['findings']): string | undefined {
  const has = (id: string) => findings.some(f => f.id === id)
  // disableAllHooks in your own files leaves the organisation's hooks running; set in the organisation's file it stops them too.
  const off = findings.find(f => f.id === 'disable-all-hooks')
  if (off && (hk.source !== 'policy' || off.itemIds.some(id => id.startsWith('policy|')))) return 'all scripts are switched off (disableAllHooks)'
  if (has(`event:${hk.id}`)) return `Claude Code has no event called ${hk.event}`
  if (has(`if:${hk.id}`)) return `an "if" condition isn't supported on ${hk.event}`
  if (has(`mcpmatch:${hk.id}`)) return `its matcher ${hk.matcher} matches no tool`
  return undefined
}

/** A matcher that names only file-editing tools, such as Edit|Write: a plain list, every name a change. */
function isEditOnly(matcher: string): boolean {
  const m = matcher.trim()
  if (!/^[A-Za-z0-9_|]+$/.test(m)) return false
  const tools = m.split('|').filter(Boolean)
  return tools.length > 0 && tools.every(t => actClassOf(t) === 'change')
}

/** The marks a closed row carries for its scripts: one per severity, and how many never run. */
function Marks(els: Els, key: string, pedals: HookItem[], findings: Snapshot['findings']) {
  const { Text } = els
  const flagged = findings.filter(f => f.severity !== 'info' && pedals.some(hk => f.itemIds.includes(hk.id)))
  const off = pedals.filter(hk => neverOf(hk, findings)).length
  return [
    ...(['high', 'warn'] as const).flatMap(sev => {
      const n = flagged.filter(f => f.severity === sev).length
      return n ? [<Text key={`${key}-${sev}`} color={SEV_COLOR[sev]}>{`${SEV_MARK[sev]}${n}`}</Text>] : []
    }),
    ...(off ? [<Text key={`${key}-off`} color="warning">{`${off} off`}</Text>] : []),
  ]
}

/** Theme colour for each step class, so the same class looks the same everywhere. */
const CLASS_COLOR: Record<StepClass, string | undefined> = { prepare: 'suggestion', receive: 'suggestion', gate: 'warning', act: 'claude', check: 'success', handback: 'suggestion' }

/** The class a step belongs to, and what the step does here: the two lines under every step's name. */
function StepFacts(els: Els, beat: StepBeat, here: string[], help: boolean, indent = 0) {
  const { Box, Text } = els
  const cls = STEP_CLASS[beat]
  const info = STEP_INFO[cls]
  return (
    <Box key={`facts-${beat}`} flexDirection="column" paddingLeft={indent}>
      <Box flexDirection="row" columnGap={1} flexWrap="wrap">
        <Text dimColor>class</Text>
        <Text bold color={CLASS_COLOR[cls]}>{info.name}</Text>
      </Box>
      <Box flexDirection="row" columnGap={1} flexWrap="wrap">
        <Text dimColor>here</Text>
        <Box flexShrink={1}>
          <Text>{here.join(' · ')}</Text>
        </Box>
      </Box>
      {help ? <Text dimColor>{info.does}</Text> : null}
      {help ? <Text dimColor>{info.scripts}</Text> : null}
    </Box>
  )
}

function PedalRows(els: Els, beat: string, pedals: HookItem[], width: number, playing: Record<string, SnapshotPlaying> = {}, findings: Snapshot['findings'] = []) {
  const { Box, Text } = els
  if (pedals.length === 0) return [<Text key={`${beat}-none`} dimColor>{'    no pedals'}</Text>]
  return pedals.map(hk => {
    const mine = loopOf(hk, playing)
    const pedal = pedalOfHook({ event: hk.event, matcher: hk.matcher, handler: hk.handler })
    const what = mine ? (mine.pedal.kind === 'run' ? `run ${mine.pedal.command}` : `remind Claude "${mine.pedal.note}"`) : describeItem(hk).split('→ ').slice(1).join('→ ')
    const where = mine ? `loop "${mine.name}"` : `${hk.matcher && hk.matcher !== '*' && BEAT_OF_EVENT[hk.event] !== 'finish' ? `for ${hk.matcher} · ` : ''}${plainName(hk.source)}`
    const never = neverOf(hk, findings)
    return (
      <Box key={`${beat}-${hk.id}`} flexDirection="column" paddingLeft={4}>
        <Text bold color={never ? 'warning' : undefined}>{explainHook({ event: hk.event, matcher: hk.matcher, isNote: pedal?.kind === 'remind', isPedal: pedal !== null, never })}</Text>
        <Text color={mine ? 'claude' : undefined}>{cut(`↯ ${what}`, Math.max(40, width * 2))}</Text>
        <Text dimColor>{cut(`  ${where}`, Math.max(40, width * 2))}</Text>
        {findings.filter(f => f.severity !== 'info' && f.itemIds.includes(hk.id)).map(f => (
          <Text key={`${beat}-${hk.id}-${f.id}`} color={SEV_COLOR[f.severity]}>{`${SEV_MARK[f.severity]} ${f.title}`}</Text>
        ))}
      </Box>
    )
  })
}

function BeatRow(els: Els, n: number, beat: LoopBeat, label: string, live: Live, pedals: HookItem[], width: number, note?: string, playing: Record<string, SnapshotPlaying> = {}, here: string[] = [], help = false, findings: Snapshot['findings'] = [], extra: ReturnType<typeof Effects> | null = null, open = true) {
  const { Box, Text } = els
  const isNow = PHASE_BEAT[live.phase] === beat
  // Closed: the whole step on one line, so the loop fits a small terminal.
  if (!open && beat !== 'other') {
    const cls = STEP_CLASS[beat]
    return (
      <Box key={`beat-${beat}`} flexDirection="row" columnGap={1} flexWrap="wrap">
        <Text bold>{`○ ${n}`}</Text>
        <Text bold>{label}</Text>
        <Text color={CLASS_COLOR[cls]}>{STEP_INFO[cls].name}</Text>
        {pedals.length ? <Text dimColor>{`↯${pedals.length}`}</Text> : null}
        {Marks(els, `marks-${beat}`, pedals, findings)}
      </Box>
    )
  }
  return (
    <Box key={`beat-${beat}`} flexDirection="column">
      <Box flexDirection="row" columnGap={1}>
        <Text color={isNow ? 'claude' : undefined} bold>{`${isNow ? '●' : '○'} ${n}`}</Text>
        <Text bold color={isNow ? 'claude' : undefined}>{label}</Text>
        {isNow ? <Text color="claude">◀ now</Text> : null}
      </Box>
      {beat === 'other' ? null : StepFacts(els, beat, here, help, 4)}
      {extra}
      {note ? <Text dimColor>{`    ${note}`}</Text> : null}
      {beat === 'tool' || pedals.length === 0 ? null : PedalRows(els, beat, pedals, width, playing, findings)}
    </Box>
  )
}

// --- Change it: ways to change this session ------------------------------------------

const STEP_ORDER = ['receive', 'gate', 'act', 'check', 'handback'] as const

function ChangesView(els: Els, $: $T, snap: Snapshot, changes: LiveChanges, width: number, help: boolean) {
  const { Box, Text, Button } = els
  const isOn = (c: Card) => (c.live ? Boolean(changes[c.live]) : false)
  const soundOf = (c: Card) => (c.live === 'doneSound' || c.live === 'askSound' ? changes[c.live] : undefined)
  const wrap = (t: string) => cut(t, Math.max(20, width) * 4)
  const card = (c: Card) => {
    const on = isOn(c)
    const isSound = c.live === 'doneSound' || c.live === 'askSound'
    const chosen = SOUNDS.find(s => s.id === (soundOf(c) ?? 'chime'))!
    return (
      <Box key={`card-${c.id}`} flexDirection="column" marginTop={1}>
        <Box flexDirection="row" columnGap={1} flexWrap="wrap">
          {c.kind === 'live' ? <Text bold color={on ? 'success' : undefined}>{on ? '● on' : '○ off'}</Text> : null}
          <Text bold>{c.title}</Text>
        </Box>
        <Text dimColor>{`step: ${STEP_INFO[c.step].name} · ${c.kind === 'live' ? 'Loop Pedal does it, writes no settings' : 'written into this project’s settings'}`}</Text>
        <Text>{wrap(c.what)}</Text>
        <Text>{wrap(`Effect: ${c.effect}`)}</Text>
        <Text color="warning">{wrap(`Risk: ${c.risk}`)}</Text>
        {help ? <Text dimColor>{wrap(`Writes: ${c.writes}`)}</Text> : null}
        {help ? <Text dimColor>{wrap(`Undo: ${c.undo}`)}</Text> : null}
        <Box flexDirection="row" columnGap={1} flexWrap="wrap">
          {c.kind === 'live' && c.live ? (
            <Button key={`live-${c.id}`} label={on ? 'Turn off' : 'Turn on'} onPress={() => setChange($, c.live!, on ? undefined : isSound ? chosen.id : true)} />
          ) : null}
          {isSound && on ? <Button key={`pick-${c.id}`} label={`Sound: ${chosen.name} ▸`} dimColor onPress={() => setChange($, c.live!, nextSound(chosen.id))} /> : null}
          {isSound ? <Button key={`hear-${c.id}`} label="▶ Hear it" dimColor onPress={() => sound($, chosen.id)} /> : null}
          {c.live === 'doneSpeak' ? <Button key={`hear-${c.id}`} label="▶ Hear it" dimColor onPress={() => speak($, DONE_LINE)} /> : null}
          {c.live === 'askSpeak' ? <Button key={`hear-${c.id}`} label="▶ Hear it" dimColor onPress={() => speak($, askLine('run npm test'))} /> : null}
          {c.goTo ? <Button key={`go-${c.id}`} label={`${c.goLabel ?? 'Open'} →`} onPress={() => goTo($, c.goTo!)} /> : null}
        </Box>
      </Box>
    )
  }
  const onCount = CARDS.filter(isOn).length
  return (
    <Box flexDirection="column">
      <Box marginTop={1}>{SectionTitle(els, 'changes-live', `Loop Pedal does these itself${onCount ? ` · ${onCount} on` : ''}`)}</Box>
      <Text dimColor>They write nothing to your settings files and stop when Loop Pedal is off or uninstalled.</Text>
      {STEP_ORDER.flatMap(st => CARDS.filter(c => c.kind === 'live' && c.step === st)).map(card)}
      <Box marginTop={1}>{SectionTitle(els, 'changes-built', 'Written into this project’s settings')}</Box>
      <Text dimColor>Made on the tab each one names. Most go into this project’s private settings file (.claude/settings.local.json); switching a script off edits the file that holds it. A change that loosens anything asks first, and Undo puts it back.</Text>
      {STEP_ORDER.flatMap(st => CARDS.filter(c => c.kind === 'built' && c.step === st)).map(card)}
    </Box>
  )
}


// --- This session: the story of each message ---------------------------------------

/** The story of the last message, in sentences, from what the pane recorded. Before any message: what is set up for the next one. */
function SessionView(els: Els, snap: Snapshot, live: Live, acts: ActivityRow[], turns: TurnRow[], width: number, help: boolean) {
  const { Box, Text } = els
  const story = storyOf(turns, acts, snap.layers)
  const hooks = itemsOf(snap).filter((i): i is HookItem => i.kind === 'hook').filter(hk => neverOf(hk, snap.findings) === undefined)
  const scriptsOn = (event: string) => hooks.filter(hk => hk.event === event).length
  const rules = setupCounts(snap.layers as Layer[])
  const setLine = (n: number, when: string) => (n ? `${plural(n, 'script')} (hooks) set to run ${when}.` : '')
  const step = (key: string, n: string, cls: string, lines: { text: string; color?: string; dim?: boolean; bold?: boolean }[]) => (
    <Box key={key} flexDirection="column" marginTop={1}>
      <Box flexDirection="row" columnGap={1}>
        <Text bold color="claude">{n}</Text>
        <Box flexShrink={1} flexDirection="column">
          {lines.map((l, i) => (
            <Text key={`${key}-${i}`} bold={l.bold} color={l.color} dimColor={l.dim}>{cut(l.text, Math.max(20, width - n.length - 1) * (l.bold ? 1 : 3))}</Text>
          ))}
          <Text dimColor>{`step: ${cls}`}</Text>
        </Box>
      </Box>
    </Box>
  )
  const last = story[story.length - 1]
  if (!last) {
    return (
      <Box flexDirection="column">
        <Box marginTop={1}>{SectionTitle(els, 'story-title', 'Nothing yet')}</Box>
        <Text>Send Claude a message. This page then tells, step by step, what Claude Code did with it.</Text>
        <Box marginTop={1}>{SectionTitle(els, 'story-ready', 'What is set up for your next message')}</Box>
        <Text>{`1. You send it.${scriptsOn('UserPromptSubmit') ? ` ${setLine(scriptsOn('UserPromptSubmit'), 'when you do')}` : ''}`}</Text>
        <Text>{`2. Claude picks a tool. Before it runs, Claude Code checks${scriptsOn('PreToolUse') ? ` ${plural(scriptsOn('PreToolUse'), 'script')} (hooks), then` : ''} your rules: ${rules.deny} block, ${rules.ask} ask-first, ${rules.allow} allow. The first match decides; with none, the permission mode does.`}</Text>
        <Text>{`3. The tool runs.${scriptsOn('PostToolUse') ? ` Then ${setLine(scriptsOn('PostToolUse'), 'after it').toLowerCase()}` : ''} Steps 2 and 3 repeat for each tool.`}</Text>
        <Text>{`4. Claude finishes and hands back to you.${scriptsOn('Stop') ? ` ${setLine(scriptsOn('Stop'), 'then')}` : ''}`}</Text>
      </Box>
    )
  }
  const working = last && live.phase !== 'idle' && live.phase !== 'finish'
  const MAX_CALLS = help ? 30 : 8
  const shown = last.calls.slice(-MAX_CALLS)
  const hidden = last.calls.length - shown.length
  const earlier = story.slice(0, -1).reverse().slice(0, help ? 10 : 3)
  const prompts = scriptsOn('UserPromptSubmit')
  const MARK: Record<'allow' | 'ask' | 'deny', string> = { allow: '✓', ask: '?', deny: '✕' }
  return (
    <Box flexDirection="column">
      <Box marginTop={1}>{SectionTitle(els, 'story-title', story.length > 1 ? `Your last message (${story.length} so far)` : 'Your message')}</Box>
      {step('story-you', '1', 'Receive', [
        { text: `You sent: “${messageLine(last.turn.text, 200)}”`, bold: true },
        ...(prompts ? [{ text: setLine(prompts, 'as you sent it'), dim: true }] : []),
      ])}
      {hidden ? <Text dimColor>{`  … ${plural(hidden, 'earlier tool call')} on this message (? Explain shows up to 30)`}</Text> : null}
      {shown.map((c, i) => step(`story-call-${c.row.id ?? i}`, String(i + 2 + hidden), didRun(c.row) ? 'Gate → Act' : 'Gate', [
        { text: c.asked, bold: true },
        { text: `${MARK[c.row.decision]} ${c.decided}`, color: LIST_COLOR[c.row.decision] },
        { text: c.result, dim: true },
      ]))}
      {last.calls.length === 0 && !working ? <Text dimColor>  Claude answered without using a tool.</Text> : null}
      {working
        ? step('story-now', String(last.calls.length + 2), 'working', [{ text: live.tool ? `Now: Claude is on ${live.tool}${live.subject ? ` ${live.subject}` : ''}.` : 'Now: Claude is thinking.', bold: true }])
        : step('story-done', String(last.calls.length + 2), 'Hand back', [
            { text: 'Claude finished and handed back to you.', bold: true },
            ...(scriptsOn('Stop') ? [{ text: setLine(scriptsOn('Stop'), 'when Claude finishes'), dim: true }] : []),
          ])}
      {earlier.length ? (
        <Box flexDirection="column" marginTop={1}>
          {SectionTitle(els, 'story-earlier', 'Earlier messages')}
          {earlier.map(t => (
            <Box key={`story-turn-${t.turn.id}`} flexDirection="column">
              <Text>{cut(`“${messageLine(t.turn.text, 200)}”`, width)}</Text>
              <Text dimColor>{cut(`   ${turnSummary(t.calls)}`, width)}</Text>
            </Box>
          ))}
        </Box>
      ) : null}
    </Box>
  )
}

function LoopView(els: Els, $: $T, snap: Snapshot, live: Live, rec: Recording, draft: Draft | null, width: number, help: boolean, acts: ActivityRow[]) {
  const { Box, Text, Button } = els
  const hooks = itemsOf(snap).filter((i): i is HookItem => i.kind === 'hook')
  const on = (beat: LoopBeat) => hooks.filter(hk => (BEAT_OF_EVENT[hk.event] ?? 'other') === beat)
  const other = on('other')
  // What each step does here: built from this project's own rules and scripts.
  const rules = setupCounts(snap.layers as Layer[])
  const isNote = (hk: HookItem) => pedalOfHook({ event: hk.event, matcher: hk.matcher, handler: hk.handler })?.kind === 'remind'
  // A script that never runs does nothing on its step, so it is counted apart.
  const runs = (hk: HookItem) => neverOf(hk, snap.findings) === undefined
  const setupOf = (beat: LoopBeat): BeatSetup => {
    const hs = on(beat).filter(runs)
    return { scripts: hs.length, notes: hs.filter(isNote).length, editOnly: hs.filter(hk => isEditOnly(hk.matcher)).length, deny: rules.deny, ask: rules.ask, allow: rules.allow }
  }
  const offPart = (beat: LoopBeat): string[] => {
    const off = on(beat).length - on(beat).filter(runs).length
    return off ? [`${plural(off, 'script')} never ${off === 1 ? 'runs' : 'run'}`] : []
  }
  // The Act step counts what ran, not what was tried: a blocked or refused call did nothing.
  const ran = acts.filter(didRun)
  const tally = tallyActs(ran.map(r => r.tool))
  const used = ACT_CLASSES.filter(c => tally[c] > 0).map(c => `${ACT_INFO[c].name} ${tally[c]}`)
  const span = windowOf(acts)
  const here = (beat: StepBeat): string[] =>
    beat === 'tool' ? (used.length ? [...(span ? [`last ${span} calls`] : []), ...used] : [span ? `none of the last ${span} calls ran` : 'no tools have run yet this session']) : [...hereParts(beat, setupOf(beat)), ...offPart(beat)]
  const lastRan = ran[ran.length - 1]
  const lastAct = lastRan ? actClassOf(lastRan.tool) : null
  const gateRules = rulesOf(snap)
  const fx = { gates: on('before').filter(hk => hk.event === 'PreToolUse' && runs(hk)).length, mode: startingMode(snap.layers as Layer[]).mode }
  // On a terminal only the step Claude is on is open; Explain opens them all.
  // A terminal with Explain off: no blank rows, so the header and every step fit about ten rows.
  // Once Claude has finished, every step closes again: the last one is not left open while you wait.
  const tight = !drawsPictures && !help
  const isOpen = (beat: LoopBeat) => help || (live.phase !== 'finish' && PHASE_BEAT[live.phase] === beat)
  // The note under "The tool runs": the kind of action and the call, cut as one line to the room it has.
  const actNote = lastRan && lastAct ? cut(`${ACT_INFO[lastAct].name} · Last: ${`${lastRan.tool} ${lastRan.subject}`.trim()}`, Math.max(16, width - 4)) : 'Read, edit, run a command, search…'
  // The drawn loop, on the surfaces that draw an Svg; the rows below stay for the details.
  const Svg = drawsPictures && 'Svg' in els ? els.Svg : null
  let picture = null
  if (Svg) {
    const beats: PictureBeat[] = ['start', 'prompt', 'before', 'after', 'finish']
    const pic: LoopPicture = { now: PHASE_BEAT[live.phase] as PictureBeat | null, counts: {}, looped: {}, laps: live.laps, act: lastAct }
    for (const b of beats) {
      // The drawing counts the pedals that run; one that never runs is listed below with the reason.
      const hs = on(b).filter(runs)
      pic.counts[b] = hs.length
      pic.looped[b] = hs.some(hk => loopOf(hk, snap.playing) !== null)
    }
    picture = (
      <Box key="loop-picture" flexDirection="column" marginTop={1}>
        <Svg key="loop-svg" source={loopSvg(pic)} alt={loopAlt(pic, liveLine(live))} />
      </Box>
    )
  }
  return (
    <Box flexDirection="column">
      <Box flexDirection="row" columnGap={1} flexWrap="wrap" marginTop={tight ? 0 : 1}>
        <Text color={live.phase === 'idle' || live.phase === 'finish' ? undefined : 'claude'} bold>{live.phase === 'idle' || live.phase === 'finish' ? '○' : '●'}</Text>
        <Text>{tight ? liveLine(live, Math.max(24, width - 2)) : liveLine(live)}</Text>
      </Box>
      {picture}
      {picture ? (
        <Box flexDirection="column" marginTop={1}>
          {LOOP_BEATS.filter(([beat]) => beat !== 'start' || on(beat).length > 0).map(([beat, n, label]) => (
            <Box key={`on-${beat}`} flexDirection="column" marginBottom={1}>
              <Text bold color={PHASE_BEAT[live.phase] === beat ? 'claude' : undefined}>{`${n} ${label}`}</Text>
              {StepFacts(els, beat as StepBeat, here(beat as StepBeat), help)}
              {beat === 'before' ? Effects(els, 'gate-effects', gateRules, help ? 12 : 4, 0, fx) : null}
              {beat === 'tool' && lastRan && lastAct ? <Text dimColor>{cut(`last: ${ACT_INFO[lastAct].name} · ${lastRan.tool} ${lastRan.subject}`.trim(), Math.max(40, width * 2))}</Text> : null}
              {on(beat).length ? PedalRows(els, beat, on(beat), width, snap.playing, snap.findings) : null}
            </Box>
          ))}
        </Box>
      ) : (
        <Box flexDirection="column" marginTop={tight ? 0 : 1}>
          {on('start').length ? BeatRow(els, 0, 'start', 'When a session starts', live, on('start'), width, undefined, snap.playing, here('start'), help, snap.findings, null, isOpen('start')) : null}
          {BeatRow(els, 1, 'prompt', 'You send a message', live, on('prompt'), width, undefined, snap.playing, here('prompt'), help, snap.findings, null, isOpen('prompt'))}
          {BeatRow(els, 2, 'before', 'Before a tool runs', live, on('before'), width, undefined, snap.playing, here('before'), help, snap.findings, Effects(els, 'gate-effects', gateRules, help ? 12 : 4, 4, fx), isOpen('before'))}
          {BeatRow(els, 3, 'tool', 'The tool runs', live, [], width, actNote, {}, here('tool'), help, [], null, isOpen('tool'))}
          {BeatRow(els, 4, 'after', 'After a tool runs', live, on('after'), width, undefined, snap.playing, here('after'), help, snap.findings, null, isOpen('after'))}
          {tight ? null : <Text dimColor>{'  ↺ 2 to 4 repeat for each tool'}</Text>}
          {BeatRow(els, 5, 'finish', 'Claude finishes', live, on('finish'), width, undefined, snap.playing, here('finish'), help, snap.findings, null, isOpen('finish'))}
          {help ? null : <Text dimColor>↺ 2–4 repeat per tool · ? opens all</Text>}
        </Box>
      )}
      {other.length ? (
        <Box flexDirection="column" marginTop={1}>
          {SectionTitle(els, 'other-title', 'Other moments')}
          {other.map(hk => (
            <Box key={`other-${hk.id}`} flexDirection="column">
              <Box flexDirection="row" columnGap={1} flexWrap="wrap">
                <Text>{`  ${EVENT_WORD[hk.event] ?? hk.event} (${hk.event})`}</Text>
                {tight ? Marks(els, `marks-other-${hk.id}`, [hk], snap.findings) : null}
              </Box>
              {tight ? null : PedalRows(els, `other-${hk.event}`, [hk], width, {}, snap.findings)}
            </Box>
          ))}
        </Box>
      ) : null}
      {help ? (
        <Box key="classes" flexDirection="column" marginTop={1}>
          {SectionTitle(els, 'classes-title', 'Kinds of step')}
          {STEP_CLASSES.map(c => (
            <Box key={`class-${c}`} flexDirection="column">
              <Text bold color={CLASS_COLOR[c]}>{STEP_INFO[c].name}</Text>
              <Text dimColor>{STEP_INFO[c].does}</Text>
            </Box>
          ))}
          <Box marginTop={1}>{SectionTitle(els, 'acts-title', 'Kinds of action (inside Act)')}</Box>
          {ACT_CLASSES.map(c => (
            <Box key={`act-${c}`} flexDirection="row" columnGap={1} flexWrap="wrap">
              <Text bold>{ACT_INFO[c].name}</Text>
              <Box flexShrink={1}>
                <Text dimColor>{ACT_INFO[c].does}</Text>
              </Box>
            </Box>
          ))}
        </Box>
      ) : null}
      {LoopsSection(els, $, snap, width)}
      {RecordSection(els, $, rec, draft, width, help)}
      <Box flexDirection="column" marginTop={1}>
        {help ? <Text dimColor>{`${plural(hooks.length, 'pedal')} set across your settings files. Pedals are scripts (hooks) set to run on a beat; Loop Pedal shows where they're set, it can't see each one fire.`}</Text> : null}
        <Box flexDirection="row" columnGap={1} flexWrap="wrap">
          <Button key="go-wiring" label="⚙ See the wiring" onPress={() => goTo($, 'board')} />
        </Box>
      </Box>
    </Box>
  )
}

function LoopsSection(els: Els, $: $T, snap: Snapshot, width: number) {
  const { Box, Text, Button } = els
  return (
    <Box key="loops" flexDirection="column" marginTop={1}>
      {SectionTitle(els, 'loops-title', 'Your loops')}
      {snap.loops.length === 0 ? <Text dimColor>No loops yet.</Text> : null}
      {snap.loops.map(loop => {
        const on = snap.playing[loop.id]
        return (
          <Box key={`loop-${loop.id}`} flexDirection="column" borderStyle="round" borderColor={on ? 'success' : 'subtle'} paddingX={1} marginTop={1}>
            <Box flexDirection="row" columnGap={1} flexWrap="wrap">
              <Text bold color="claude">{loop.name}</Text>
              {on ? <Text color="success">▶ playing here</Text> : <Text dimColor>stopped</Text>}
              {on && on.missing ? <Text color="warning">{`${plural(on.missing, 'pedal')} gone from the file`}</Text> : null}
            </Box>
            {loop.pedals.map((pd, i) => (
              <Text key={`loop-${loop.id}-p${i}`}>{cut(`  ↯ ${pedalText(pd as Pedal)}`, Math.max(40, width * 2))}</Text>
            ))}
            {loop.dropped.map((why, i) => (
              <Text key={`loop-${loop.id}-d${i}`} color="warning">{`  Left out: ${why}`}</Text>
            ))}
            <Box flexDirection="row" columnGap={1} flexWrap="wrap">
              {on ? (
                <Button key={`loop-stop-${loop.id}`} label="Stop" onPress={() => stopPlayingLoop($, loop.id)} />
              ) : loop.pedals.length ? (
                <Button key={`loop-play-${loop.id}`} label="Play" onPress={() => playSavedLoop($, loop.id, null)} />
              ) : (
                <Text dimColor>Nothing in it can be played.</Text>
              )}
              {on ? null : <Button key={`loop-del-${loop.id}`} label="Delete" dimColor onPress={() => deleteLoop($, loop.id)} />}
            </Box>
          </Box>
        )
      })}
    </Box>
  )
}

function RecordSection(els: Els, $: $T, rec: Recording, draft: Draft | null, width: number, help: boolean) {
  const { Box, Text, Button, Input, Select } = els
  if (rec.on) {
    return (
      <Box key="record" flexDirection="column" marginTop={1}>
        {SectionTitle(els, 'record-title', 'Recording')}
        <Text color="claude">{`● ${plural(rec.steps.length, 'tool')} in ${plural(rec.turn, 'turn')} so far`}</Text>
        {help ? <Text dimColor>Work with Claude as usual. Loop Pedal notes which commands ran, and when.</Text> : null}
        <Box flexDirection="row" columnGap={1}>
          <Button key="rec-stop" label="■ Stop recording" onPress={() => stopRecording($)} />
        </Box>
      </Box>
    )
  }
  if (draft) {
    const kind = ADD_KINDS.find(k => k.value === draft.add) ?? ADD_KINDS[0]!
    const kept = draft.pedals.filter(x => x.keep).length
    return (
      <Box key="record" flexDirection="column" marginTop={1}>
        {SectionTitle(els, 'draft-title', 'New loop')}
        {draft.pedals.length === 0 ? <Text dimColor>No pedals yet. Add one below.</Text> : <Text dimColor>Only kept pedals are saved.</Text>}
        {draft.skipped ? <Text dimColor>{`${plural(draft.skipped, 'command')} from the recording ${draft.skipped === 1 ? 'was' : 'were'} left out: risky, or not plain words.`}</Text> : null}
        {draft.pedals.map((x, i) => (
          <Box key={`draft-${i}`} flexDirection="column">
            <Box flexDirection="row" columnGap={1} flexWrap="wrap">
              <Text color={x.keep ? 'success' : undefined} dimColor={!x.keep}>{cut(`${x.keep ? '✓' : '○'} ${pedalText(x.pedal as Pedal)}`, Math.max(40, width * 2))}</Text>
              <Button key={`draft-keep-${i}`} label={x.keep ? 'Kept' : 'Keep'} dimColor={x.keep} onPress={() => toggleKeep($, i)} />
            </Box>
            {help ? <Text dimColor>{`  ${x.reason}`}</Text> : null}
          </Box>
        ))}
        <Box flexDirection="column" marginTop={1}>
          <Select key="draft-kind" label="Add a pedal" options={ADD_KINDS.map(k => ({ value: k.value, label: k.label }))} value={kind.value} onSelect={value => void setDraftKind($, value)} />
          <Input key="draft-add" placeholder={kind.placeholder} submitLabel="Add" onSubmit={value => void addDraftPedal($, value)} />
          {help ? <Text dimColor>Commands are plain words, like npm run lint or make test, and can be chained with &&. Risky commands are refused.</Text> : <Text dimColor>Plain words only. Risky commands are refused.</Text>}
        </Box>
        <Box flexDirection="column" marginTop={1}>
          <Input key="draft-name" placeholder="Name this loop, e.g. Ship it" submitLabel={`Save loop (${kept} kept)`} onSubmit={value => void saveDraft($, value)} />
          <Box flexDirection="row" columnGap={1}>
            <Button key="draft-discard" label="Discard" dimColor onPress={() => discardDraft($)} />
          </Box>
        </Box>
      </Box>
    )
  }
  return (
    <Box key="record" flexDirection="column" marginTop={1}>
      {SectionTitle(els, 'record-title', 'Record a loop')}
      {help ? <Text dimColor>Press Record, work with Claude as usual, then press Stop. Loop Pedal turns the commands that ran into pedals you can keep. Nothing is written to your settings until you press Play.</Text> : <Text dimColor>● Record → work → ■ Stop → keep pedals → ▶ Play</Text>}
      <Box flexDirection="row" columnGap={1} flexWrap="wrap">
        <Button key="rec-start" label="● Record" onPress={() => startRecording($)} />
        <Button key="draft-new" label="Build one by hand" dimColor onPress={() => newDraft($)} />
      </Box>
    </Box>
  )
}

// --- Overview (Breadboard) ------------------------------------------------------

function StartView(els: Els, $: $T, snap: Snapshot, help: boolean, changes: LiveChanges = {}) {
  const { Box, Text, Button } = els
  const hasSvg = drawsPictures && 'Svg' in els
  const layers = snap.layers as Layer[]
  const all = setupCounts(layers)
  const mode = startingMode(layers)
  const modeInfo = MODE_TEXT[mode.mode] ?? { name: mode.mode, text: "a mode Breadboard doesn't know yet" }
  const toCheck = snap.findings.filter(f => f.severity !== 'info').length
  const onNames = Object.keys(snap.profiles).map(id => PROFILES.find(p => p.id === id)?.name ?? id)
  // Scripts set before a tool: the ones that run, and the ones that never do.
  const gateItems = itemsOf(snap).filter((i): i is HookItem => i.kind === 'hook' && i.event === 'PreToolUse')
  const gatesOff = gateItems.filter(hk => neverOf(hk, snap.findings)).length
  const gates = gateItems.length - gatesOff

  // 1. Right now: the setup as four numbers. Tiles where a picture is drawn, one coloured row in the terminal.
  const setup = { allow: all.allow, ask: all.ask, deny: all.deny, scripts: all.hooks, toCheck }
  const now = (
    <Box key="now" flexDirection="column" marginTop={1}>
      {hasSvg ? (
        Picture(els, 'setup-picture', setupSvg(setup), setupAlt(setup))
      ) : (
        <Box flexDirection="row" columnGap={2} flexWrap="wrap">
          <Text color="success" bold>{`✓ ${all.allow} allowed`}</Text>
          <Text color="warning" bold>{`? ${all.ask} ask first`}</Text>
          <Text color="error" bold>{`✕ ${all.deny} blocked`}</Text>
          <Text bold>{`↯ ${plural(all.hooks, 'script')}`}</Text>
        </Box>
      )}
      <Box flexDirection="row" columnGap={1} flexWrap="wrap">
        {!hasSvg && toCheck ? <Text color="warning">{`▲ ${toCheck} to check`}</Text> : null}
        {!hasSvg && !toCheck ? <Text color="success">✓ Nothing risky found</Text> : null}
        {toCheck ? <Button key="go-check" label="Show me" onPress={() => goTo($, 'lint')} /> : null}
      </Box>
      <Box flexDirection="row" columnGap={1} flexWrap="wrap">
        <Text dimColor>Files start in</Text>
        <Text bold>{modeInfo.name}</Text>
        <Text dimColor>·</Text>
        <Text dimColor>Presets</Text>
        <Text bold={onNames.length > 0} dimColor={onNames.length === 0}>{onNames.length ? onNames.join(', ') : 'none'}</Text>
      </Box>
      <Text dimColor>{`${modeInfo.name}, when no rule matches: ${modeInfo.text}.`}</Text>
      <Text dimColor>{`That is the mode your files start in. The mode you're in right now shows under the prompt${help ? ', and you can switch it any time' : ''}.`}</Text>
    </Box>
  )

  // 2. What do you want to do? One button each.
  const goals = (
    <Box key="goals" flexDirection="column" marginTop={1}>
      {SectionTitle(els, 'goals-title', 'Go to')}
      <Box flexDirection="row" columnGap={1} flexWrap="wrap">
        {GOALS.map(([, id, label]) => (
          <Button key={`go-${id}`} label={label} onPress={() => goTo($, id)} />
        ))}
      </Box>
    </Box>
  )

  // 3. How one action gets decided: the real order Claude Code checks in.
  const steps: [string, string, string, string, string][] = [
    ['↯', 'claude', `Scripts that run before a tool (hooks) · ${gates}`, 'Any one of them can stop the action or change it. One that approves it skips the question only when no blocking or ask-first rule matches.', 'step-hooks'],
    ['✕', 'error', `Blocked list (deny) · ${all.deny}`, 'A match stops it. Nothing below can undo that.', 'step-deny'],
    ['?', 'warning', `Ask-first list (ask) · ${all.ask}`, 'A match asks you, even if an allow rule also matches.', 'step-ask'],
    ['✓', 'success', `Allowed list (allow) · ${all.allow}`, 'A match runs it without asking.', 'step-allow'],
    ['○', 'subtle', 'Nothing matched', `The mode you're in decides. Your files start in ${modeInfo.name}: ${modeInfo.text}.`, 'step-mode'],
  ]
  const decide = { gates, deny: all.deny, ask: all.ask, allow: all.allow }
  const flow = (
    <Box key="flow" flexDirection="column" marginTop={1}>
      {SectionTitle(els, 'flow-title', 'How one action is decided (the Gate step)')}
      {Picture(els, 'decide-picture', decideSvg(decide), decideAlt(decide))}
      {hasSvg && !help
        ? null
        : steps.flatMap(([mark, color, title, effect, key], i) => [
            <Box key={key} flexDirection="row" gap={1}>
              <Text color={color} bold>{`${i + 1} ${mark}`}</Text>
              <Box flexDirection="column" flexShrink={1}>
                <Text bold>{title}</Text>
                {help ? <Text dimColor>{effect}</Text> : null}
              </Box>
            </Box>,
          ])}
      {hasSvg ? null : <Text dimColor>Top to bottom. The first match wins.</Text>}
      <Box marginTop={1}>{SectionTitle(els, 'effects-title', 'What that means here')}</Box>
      {gates ? <Text>{`↯ ${plural(gates, 'script')} ${gates === 1 ? 'runs' : 'run'} before any rule is read. Each can stop a tool, change it, or approve what no rule covers (see Loop).`}</Text> : null}
      {gatesOff ? <Text color="warning">{`↯ ${plural(gatesOff, 'script')} set before a tool never ${gatesOff === 1 ? 'runs' : 'run'}. The Loop tab says why.`}</Text> : null}
      {Effects(els, 'overview-effects', rulesOf(snap), help ? 12 : 4, 0, { gates, mode: mode.mode })}
      {help ? <Text dimColor>Rules from every settings file are added together first, so a block in any file beats an allow in any other.</Text> : null}
    </Box>
  )

  // 4. Which file wins, for one-value settings.
  const stack: StackLayer[] = SOURCES.map(src => {
    const layer = snap.layers.find(l => l.source === src)
    const c = layer ? setupCounts(layers, src) : null
    return { state: !layer ? 'off' : layer.isBroken ? 'broken' : 'on', isLocked: !EDITABLE.has(src), rules: c ? c.allow + c.ask + c.deny : 0, scripts: c?.hooks ?? 0, settings: c?.settings ?? 0 }
  })
  const ladder = (
    <Box key="ladder" flexDirection="column" marginTop={1}>
      {SectionTitle(els, 'ladder-title', 'Which file wins')}
      {help ? <Text dimColor>Rules and scripts add up across files. A one-value setting, such as the model, comes from the highest file that sets it.</Text> : null}
      {Picture(els, 'stack-picture', stackSvg(stack), stackAlt(stack))}
      {hasSvg
        ? null
        : SOURCES.map((src, i) => {
            const layer = snap.layers.find(l => l.source === src)
            const c = stack[i]!
            const what = c.state === 'off' ? 'not in use' : c.state === 'broken' ? 'broken: not valid JSON, so skipped' : [c.rules && plural(c.rules, 'rule'), c.scripts && plural(c.scripts, 'script'), c.settings && plural(c.settings, 'setting')].filter(Boolean).join(' · ') || 'empty'
            return (
              <Box key={`rank-${src}`} flexDirection="row" gap={1}>
                <Text color={layer ? 'claude' : undefined} dimColor={!layer} bold>{String(i + 1)}</Text>
                <Box flexDirection="column" flexShrink={1}>
                  <Text dimColor={!layer}>{`${plainName(src)}${EDITABLE.has(src) ? '' : ' (locked)'}`}</Text>
                  <Text dimColor color={layer?.isBroken ? 'error' : undefined}>{what}</Text>
                </Box>
              </Box>
            )
          })}
    </Box>
  )

  // 5. The words, only when asked for.
  const words = help ? (
    <Box key="words" flexDirection="column" marginTop={1}>
      {SectionTitle(els, 'words-title', 'Words used here')}
      {WORDS.map(([word, meaning]) => (
        <Box key={`word-${word}`} flexDirection="column">
          <Text bold>{word}</Text>
          <Text dimColor>{meaning}</Text>
        </Box>
      ))}
    </Box>
  ) : null

  // 2. What you have changed, from every place a change is made, each with where to adjust it.
  const soundName = (id?: string) => SOUNDS.find(x => x.id === id)?.name
  const mine: { key: string; text: string; tab: BoardTab }[] = [
    ...(changes.doneSound ? [{ key: 'done-sound', text: `♪ ${soundName(changes.doneSound)} when Claude finishes`, tab: 'changes' as BoardTab }] : []),
    ...(changes.askSound ? [{ key: 'ask-sound', text: `♪ ${soundName(changes.askSound)} when a call needs your permission`, tab: 'changes' as BoardTab }] : []),
    ...(changes.doneSpeak ? [{ key: 'done-speak', text: '“Claude is done” said aloud', tab: 'changes' as BoardTab }] : []),
    ...(changes.askSpeak ? [{ key: 'ask-speak', text: 'What Claude asks, said aloud', tab: 'changes' as BoardTab }] : []),
    ...onNames.map(n => ({ key: `preset-${n}`, text: `Preset ${n} on`, tab: 'profiles' as BoardTab })),
    ...Object.values(snap.playing ?? {}).map(pl => ({ key: `loop-${pl.name}`, text: `Loop “${pl.name}” playing`, tab: 'loop' as BoardTab })),
    ...(snap.parked.length ? [{ key: 'parked', text: `${plural(snap.parked.length, 'script')} switched off`, tab: 'board' as BoardTab }] : []),
  ]
  const yours = (
    <Box key="yours" flexDirection="column" marginTop={1}>
      {SectionTitle(els, 'yours-title', `Your changes${mine.length ? ` · ${mine.length}` : ''}`)}
      {mine.length === 0 ? <Text dimColor>None yet. Sounds, spoken lines, pedals and presets you turn on show here, each with where to adjust it.</Text> : null}
      {mine.map(c => (
        <Box key={`yours-${c.key}`} flexDirection="row" columnGap={1} flexWrap="wrap">
          <Text>{c.text}</Text>
          <Button key={`adjust-${c.key}`} label="Adjust" dimColor onPress={() => goTo($, c.tab)} />
        </Box>
      ))}
      <Button key="go-changes" label="See what you can change →" dimColor onPress={() => goTo($, 'changes')} />
    </Box>
  )

  return (
    <Box flexDirection="column">
      {now}
      {yours}
      {goals}
      {flow}
      {ladder}
      {words}
    </Box>
  )
}

// --- Settings ---------------------------------------------------------------

function hookLine(item: HookItem): string {
  const when = EVENT_WORD[item.event] ?? item.event
  const which = item.matcher && item.matcher !== '*' ? `, for ${item.matcher}` : ''
  return `${when} (${item.event})${which}`
}

function SettingsView(els: Els, $: $T, snap: Snapshot, width: number, help: boolean) {
  const { Box, Text, Button } = els
  const items = itemsOf(snap)
  const sections = SOURCES.flatMap((src, rank) => {
    const layer = snap.layers.find(l => l.source === src)
    if (!layer) return []
    const mine = items.filter(i => i.source === src)
    const canEdit = EDITABLE.has(src) && !layer.isBroken
    const groups = (['deny', 'ask', 'allow'] as const).flatMap(list => {
      const rules = mine.filter((i): i is Extract<Item, { kind: 'rule' }> => i.kind === 'rule' && i.list === list)
      if (rules.length === 0) return []
      return [
        <Text key={`${src}-${list}-head`} color={LIST_COLOR[list]} bold>{`${LIST_MARK[list]} ${LIST_WORD[list]} (${list}) · ${rules.length}`}</Text>,
        ...rules.map(item => {
          const tag = list === 'allow' ? classifyRule(item.rule) : null
          return (
            <Box key={item.id} flexDirection="row" columnGap={1} flexWrap="wrap">
              <Text>{cut(`  ${item.rule}`, Math.max(20, width - 4))}</Text>
              {(e => (e.dead ? <Text color="warning">{`no effect: ${e.dead}`}</Text> : e.carve ? <Text dimColor>{`exception: ${e.carve}`}</Text> : <Text dimColor>{`${e.verb} ${e.target}`}</Text>))(explainRule(item.rule, item.source, item.list))}
              {tag && tag.risk !== 'routine' && tag.risk !== 'safe' ? <Text color={tag.risk === 'never' ? 'error' : 'warning'}>[{ALLOW_TAG[tag.risk]}]</Text> : null}
              {canEdit && list === 'allow' ? <Button key={`drop-${item.id}`} label="Stop allowing" dimColor onPress={() => dropAllowRule($, item.id)} /> : null}
            </Box>
          )
        }),
      ]
    })
    const hooks = mine.filter((i): i is HookItem => i.kind === 'hook')
    const settings = mine.filter((i): i is Extract<Item, { kind: 'setting' }> => i.kind === 'setting')
    return [
      <Box key={`layer-${src}`} flexDirection="column" marginTop={1}>
        <Box flexDirection="row" gap={1}>
          <Text color="claude" bold>{String(rank + 1)}</Text>
          <Text bold>{plainName(src)}</Text>
          {EDITABLE.has(src) ? null : <Text dimColor>(locked)</Text>}
        </Box>
        {help ? <Text dimColor>{SOURCE_ROLE[src]}</Text> : null}
        {layer.path ? <Text dimColor>{cut(layer.path, width)}</Text> : null}
        {layer.isBroken ? <Text color="error">This file isn't valid JSON, so Claude Code skips it. Fix it in an editor; Breadboard won't change it.</Text> : null}
        {mine.length === 0 && !layer.isBroken ? <Text dimColor>  Nothing set here.</Text> : null}
        {groups}
        {hooks.length > 0 ? <Text bold>{`↯ Scripts on events (hooks) · ${hooks.length}`}</Text> : null}
        {hooks.map(item => (
          <Box key={item.id} flexDirection="column">
            <Box flexDirection="row" columnGap={1} flexWrap="wrap">
              <Text>{`  ${hookLine(item)}`}</Text>
              {(never => <Text dimColor={!never} color={never ? 'warning' : undefined}>{(pd => explainHook({ event: item.event, matcher: item.matcher, isNote: pd?.kind === 'remind', isPedal: pd !== null, never }))(pedalOfHook({ event: item.event, matcher: item.matcher, handler: item.handler }))}</Text>)(neverOf(item, snap.findings))}
              {canEdit ? <Button key={`park-${item.id}`} label="Switch off" dimColor onPress={() => parkHook($, item.id, false)} /> : null}
            </Box>
            <Text dimColor>{cut(`    runs ${describeItem(item).split('→ ').slice(1).join('→ ')}`, Math.max(20, width))}</Text>
          </Box>
        ))}
        {settings.length > 0 ? <Text bold>{`⚙ Other settings · ${settings.length}`}</Text> : null}
        {settings.map(item => (
          <Text key={item.id}>{cut(`  ${describeItem(item)}`, Math.max(20, width))}</Text>
        ))}
      </Box>,
    ]
  })
  return (
    <Box flexDirection="column">
      {snap.layers.length === 0 ? <Text dimColor>No settings files yet, so everything is at Claude Code's defaults.</Text> : null}
      {sections}
      {snap.parked.length > 0 ? (
        <Box flexDirection="column" marginTop={1}>
          <Text bold>Switched off by Breadboard</Text>
          {help ? <Text dimColor>Breadboard took these scripts out of your settings and kept a copy, so you can put each one back.</Text> : null}
          {snap.parked.map((ph, i) => (
            <Box key={`parked-${i}`} flexDirection="row" columnGap={1} flexWrap="wrap">
              <Text dimColor>{cut(`  ↯ ${hookText(ph)}`, Math.max(20, width - 4))}</Text>
              <Button key={`restore-${i}`} label="Switch on again" onPress={() => unparkHook($, ph.parkId, false)} />
            </Box>
          ))}
        </Box>
      ) : null}
    </Box>
  )
}

// --- To check -----------------------------------------------------------------

function CheckView(els: Els, $: $T, snap: Snapshot, help: boolean) {
  const { Box, Text, Button } = els
  const hasSvg = drawsPictures && 'Svg' in els
  const n = { high: 0, warn: 0, info: 0 }
  for (const f of snap.findings) n[f.severity] += 1
  const summary = hasSvg ? (
    Picture(els, 'checks-picture', checksSvg(n), checksAlt(n))
  ) : (
    <Box key="checks-row" flexDirection="row" columnGap={2} flexWrap="wrap" marginTop={1}>
      {(['high', 'warn', 'info'] as const).map(sev => (
        <Text key={`n-${sev}`} color={SEV_COLOR[sev]} bold>{`${SEV_MARK[sev]} ${n[sev]} ${SEV_WORD[sev].toLowerCase()}`}</Text>
      ))}
    </Box>
  )
  const legend = !help ? null : (
    <Box key="legend" flexDirection="column" marginTop={1}>
      <Text color={SEV_COLOR.high}>{`${SEV_MARK.high} ${SEV_WORD.high}: could let something harmful through`}</Text>
      <Text color={SEV_COLOR.warn}>{`${SEV_MARK.warn} ${SEV_WORD.warn}: probably not what you meant`}</Text>
      <Text color={SEV_COLOR.info}>{`${SEV_MARK.info} ${SEV_WORD.info}: no action needed`}</Text>
    </Box>
  )
  if (snap.findings.length === 0) {
    return <Text color="success">{`Nothing to check. Breadboard looked at ${plural(snap.layers.length, 'settings file')}.`}</Text>
  }
  return (
    <Box flexDirection="column">
      {summary}
      {legend}
      {snap.findings.slice(0, 30).map(f => (
        <Box key={`f-${f.id}`} flexDirection="column" marginTop={1}>
          <Text color={SEV_COLOR[f.severity]} bold>{`${SEV_MARK[f.severity]} ${SEV_WORD[f.severity]}`}</Text>
          <Text bold>{f.title}</Text>
          <Text dimColor>{f.detail.charAt(0).toUpperCase() + f.detail.slice(1)}</Text>
          {f.fix?.kind === 'remove-rule' ? <Button key={`fix-${f.id}`} label="Stop allowing this rule" onPress={() => dropAllowRule($, f.fix!.itemId)} /> : null}
          {f.fix?.kind === 'park-hook' ? <Button key={`fix-${f.id}`} label="Switch this script off" onPress={() => parkHook($, f.fix!.itemId, false)} /> : null}
        </Box>
      ))}
    </Box>
  )
}

// --- History --------------------------------------------------------------------

function decidedBy(r: ActivityRow): string {
  if (r.rule) return `${r.decision === 'deny' ? 'blocked list' : r.decision === 'ask' ? 'ask-first list' : 'allowed list'}: ${r.rule}`
  if (r.hook) return `script: ${r.hook}`
  if (r.setting) return `setting: ${r.setting}`
  if (r.reason) return r.reason
  return 'no rule matched, so the mode decided'
}

function HistoryView(els: Els, $: $T, snap: Snapshot, acts: ActivityRow[], width: number, help: boolean) {
  const { Box, Text, Button } = els
  const rows = [...acts].reverse().slice(0, help ? 25 : 10)
  const tally = { allow: 0, ask: 0, deny: 0 }
  for (const r of acts) if (r.decision in tally) tally[r.decision] += 1
  // The list keeps the last 150 calls. Once it is full, every count here says so.
  const span = windowOf(acts)
  const pic = { unasked: tally.allow, asked: tally.ask, blocked: tally.deny, recent: acts.map(r => r.decision), window: span }
  const total = acts.length
  // By kind of action: only the calls that ran. A blocked call did nothing.
  const ran = acts.filter(didRun)
  const actTally = tallyActs(ran.map(r => r.tool))
  const BAR = 24
  const seg = (k: 'allow' | 'ask' | 'deny') => (total ? Math.max(tally[k] ? 1 : 0, Math.round((BAR * tally[k]) / total)) : 0)
  return (
    <Box flexDirection="column">
      <Box marginTop={1}>{SectionTitle(els, 'history-title', span ? `Last ${span} tool calls` : 'This session')}</Box>
      {drawsPictures && 'Svg' in els ? (
        Picture(els, 'history-picture', historySvg(pic), historyAlt(pic))
      ) : (
        <Box key="history-bar" flexDirection="column">
          {total ? (
            <Box flexDirection="row">
              {(['allow', 'ask', 'deny'] as const).map(k => (seg(k) ? <Text key={`bar-${k}`} color={LIST_COLOR[k]}>{'█'.repeat(seg(k))}</Text> : null))}
            </Box>
          ) : null}
          <Box flexDirection="row" columnGap={2} flexWrap="wrap">
            {(['allow', 'ask', 'deny'] as const).map(k => (
              <Text key={`tally-${k}`} color={LIST_COLOR[k]} bold>{`${LIST_MARK[k]} ${tally[k]} ${TALLY_WORD[k]}`}</Text>
            ))}
          </Box>
        </Box>
      )}
      {ran.length ? (
        <Box key="acts" flexDirection="column" marginTop={1}>
          {SectionTitle(els, 'acts-title', 'What ran, by kind of action')}
          {drawsPictures && 'Svg' in els ? (
            Picture(els, 'acts-picture', actsSvg(actTally), actsAlt(actTally, span))
          ) : (
            <Box flexDirection="row" columnGap={2} flexWrap="wrap">
              {ACT_CLASSES.filter(c => actTally[c] > 0).map(c => (
                <Text key={`act-${c}`} bold>{`${ACT_INFO[c].name} ${actTally[c]}`}</Text>
              ))}
            </Box>
          )}
        </Box>
      ) : null}
      {rows.length === 0 ? <Text dimColor>Nothing yet.</Text> : null}
      {!help && acts.length > rows.length ? <Text dimColor>{`Latest ${rows.length} of ${acts.length}`}</Text> : null}
      {rows.map((r, i) => {
        const answer = `${r.outcome === 'ran' ? ' · you said yes' : r.outcome === 'refused' ? ' · you said no' : ''}${r.stopped ? ' · then refused' : ''}`
        return (
          <Box key={`a-${r.id ?? i}`} flexDirection="column">
            <Box flexDirection="row" gap={1}>
              <Text color={LIST_COLOR[r.decision]} bold>{`${LIST_MARK[r.decision]} ${OUTCOME_WORD[r.decision]}`}</Text>
              <Text dimColor>{ACT_INFO[actClassOf(r.tool)].name}</Text>
              <Box flexShrink={1}>
                <Text>{cut(`${r.tool} ${r.subject}`, Math.max(16, width - (LIST_MARK[r.decision].length + OUTCOME_WORD[r.decision].length + ACT_INFO[actClassOf(r.tool)].name.length + 3)))}</Text>
              </Box>
            </Box>
            <Text dimColor>{cut(`   ${decidedBy(r)}${answer}`, Math.max(20, width))}</Text>
          </Box>
        )
      })}
      <Box flexDirection="column" marginTop={1}>
        {SectionTitle(els, 'friction-title', 'You keep saying yes to these')}
        {snap.suggestions.length === 0 ? (
          <Text dimColor>{help ? 'None yet. Once you approve the same kind of command 3 or more times, and never refuse it, it shows up here. Risky commands never do.' : 'None yet. Shows up after 3 yeses.'}</Text>
        ) : help ? (
          <Text dimColor>Allow one here and Claude stops asking for it in this project. You see the exact rule before anything changes.</Text>
        ) : null}
        {snap.suggestions.map(s => (
          <Box key={`s-${s.prefix}`} flexDirection="row" columnGap={1} flexWrap="wrap">
            <Text>{cut(`  ${s.prefix} — you said yes ${s.approved}×`, Math.max(20, width - 4))}</Text>
            {s.risk === 'runs-code' ? <Text color="warning">[runs project code]</Text> : null}
            <Button key={`allow-${s.prefix}`} label="Always allow here" dimColor onPress={() => allowSuggestion($, s.prefix, null)} />
          </Box>
        ))}
      </Box>
    </Box>
  )
}

// --- Presets ------------------------------------------------------------------

function PhoneBox(els: Els, $: $T, snap: Snapshot, help: boolean) {
  const { Box, Text, Button } = els
  const rows = (['remoteControlAtStartup', 'inputNeededNotifEnabled'] as const).map(key => {
    const { value, source } = effective(snap.layers as Layer[], key)
    const isLocked = source === 'policy' || source === 'flag'
    const state = value === true ? 'on' : value === false ? 'off' : 'not set here (your account decides)'
    const short = key === 'remoteControlAtStartup' ? 'auto' : 'push'
    return (
      <Box key={`phone-${short}`} flexDirection="column" marginTop={1}>
        <Text>{PHONE_LABEL[key]}</Text>
        <Box flexDirection="row" columnGap={1} flexWrap="wrap">
          <Text color={value === true ? 'success' : undefined} dimColor={value !== true}>{`  ${state}${isLocked ? ` (set by ${plainName(source!)})` : ''}`}</Text>
          {isLocked ? null : value === true ? (
            <Button key={`phone-${short}-off`} label="Turn off" dimColor onPress={() => setPhoneKey($, key, false, false)} />
          ) : (
            <Button key={`phone-${short}-on`} label="Turn on" onPress={() => setPhoneKey($, key, true, false)} />
          )}
        </Box>
      </Box>
    )
  })
  return (
    <Box flexDirection="column" marginTop={1}>
      <Text bold>Your phone (Remote Control)</Text>
      {help ? <Text dimColor>Remote Control lets you watch and answer this session from the Claude app on your phone.</Text> : null}
      <Box flexDirection="row" columnGap={1} flexWrap="wrap">
        <Text>Connect this session now</Text>
        <Button key="phone-connect" label="Connect my phone" onPress={() => connectPhone($, false)} />
      </Box>
      {rows}
      {help ? <Text dimColor>In the Desktop app, auto-connect has its own switch: Settings, then Code, then "Connect new sessions to Remote Control".</Text> : null}
    </Box>
  )
}

/** "3 ask-first rules and 11 blocking rules", or '' when there are none. */
function ruleCounts(rules: { allow?: string[]; ask?: string[]; deny?: string[] }): string {
  return [
    rules.ask?.length ? plural(rules.ask.length, 'ask-first rule') : '',
    rules.deny?.length ? plural(rules.deny.length, 'blocking rule') : '',
    rules.allow?.length ? plural(rules.allow.length, 'allow rule') : '',
  ].filter(Boolean).join(' and ')
}

function PresetsView(els: Els, $: $T, snap: Snapshot, width: number, help: boolean) {
  const { Box, Text, Button } = els
  // The file a preset writes, as the board last read it.
  const localLayer = snap.layers.find(l => l.source === 'local')
  // On, off, or on with rules gone from the file (some of them or all), or on with a file that can't be read:
  // the last two never read as plain "on".
  const state = (id: string): PresetState => {
    const on = snap.profiles[id]
    return !on ? 'off' : localLayer?.isBroken ? 'unreadable' : on.missing?.length ? 'partial' : 'on'
  }
  const dial = { careful: state('careful'), away: state('away'), sprint: state('sprint') }
  const pin = (id: 'careful' | 'away' | 'sprint', name: string) => {
    const st = dial[id]
    const color = st === 'partial' || st === 'unreadable' ? 'error' : st === 'on' ? (id === 'sprint' ? 'success' : 'warning') : undefined
    return <Text key={`pin-${id}`} bold={st !== 'off'} dimColor={st === 'off'} color={color}>{`${st === 'on' ? '●' : st === 'off' ? '○' : '◐'} ${name}${st === 'partial' ? ' (rules gone)' : st === 'unreadable' ? " (can't read file)" : ''}`}</Text>
  }
  const scale = drawsPictures && 'Svg' in els ? (
    Picture(els, 'dial-picture', dialSvg(dial), dialAlt(dial))
  ) : (
    <Box key="dial-row" flexDirection="row" columnGap={1} flexWrap="wrap" marginTop={1}>
      <Text dimColor>asks more ◀</Text>
      {pin('careful', 'Careful')}
      {pin('away', 'Away')}
      <Text dimColor>┼</Text>
      {pin('sprint', 'Sprint')}
      <Text dimColor>▶ asks less</Text>
    </Box>
  )
  const chooser = !help ? null : (
    <Box key="chooser" flexDirection="column" marginTop={1}>
      {SectionTitle(els, 'chooser-title', 'Which one fits?')}
      {PROFILES.map(profile => (
        <Box key={`pick-${profile.id}`} flexDirection="column">
          <Text color="claude" bold>{`→ ${profile.name}`}</Text>
          <Box paddingLeft={2}>
            <Text>{sentence(PRESET_GUIDE[profile.id]?.when ?? profile.summary)}</Text>
          </Box>
        </Box>
      ))}
      <Text dimColor>Careful and Away can be on together. All three only touch this project.</Text>
    </Box>
  )
  return (
    <Box flexDirection="column">
      {scale}
      {chooser}
      {PROFILES.map(profile => {
        const on = snap.profiles[profile.id]
        const guide = PRESET_GUIDE[profile.id]
        const patch = profile.id === 'sprint' ? { allow: snap.suggestions.flatMap(s => s.rules) } : profile.patch
        // The counts, the plain-words rows and the rule line all come from this one value: what Apply would add
        // to the file as the board last read it, or, once the preset is on, which of its rules are in that file.
        // The preset's whole list shows only as the M in "N of its M rules". "Rules missing" comes from the snapshot.
        const card = presetCard(profile.id, patch, on, localLayer?.settings ?? {}, Boolean(localLayer?.isBroken))
        const shown = card.state === 'on' ? card.held : card.add
        const plus = card.state === 'on' ? '' : '+'
        const preview = [...shown.deny.map(r => `block ${r}`), ...shown.ask.map(r => `ask ${r}`), ...shown.allow.map(r => `allow ${r}`)]
        // Said in place of the counts when there is nothing to count.
        const nothing =
          preview.length > 0 ? ''
          : card.state === 'on'
            ? card.unreadable ? "Can't tell which of its rules are in settings.local.json: the file can't be read (it isn't one JSON object)."
              : card.missing > 0 ? 'None of its rules are in settings.local.json.'
              : 'It added no rules of its own, so turning it off removes none.'
          : card.total === 0 ? (profile.id === 'sprint' ? 'Nothing to add yet' : 'Nothing to add.')
          : card.unreadable ? "Can't tell what it would add: settings.local.json can't be read (it isn't one JSON object). Apply writes nothing until that is fixed."
          : `Adds nothing: ${card.total === 1 ? 'its one rule is' : `all ${card.total} of its rules are`} already in settings.local.json. ${profile.id === 'sprint' ? 'Applying asks you to confirm, then turns it on.' : 'Applying turns it on.'}`
        const already = card.state === 'off' && preview.length > 0 && card.already > 0
          ? `${card.already} of its ${plural(card.total, 'rule')} ${card.already === 1 ? 'is' : 'are'} already in settings.local.json.`
          : ''
        const where = "this project's private settings file (settings.local.json)"
        const explained =
          card.state === 'on' ? (preview.length ? `In place now: ${ruleCounts(shown)} of this preset, in ${where}.` : nothing)
          : preview.length ? `What it changes: Adds ${ruleCounts(shown)} to ${where}.`
          : card.total === 0 && profile.id === 'sprint' ? 'What it changes: Nothing yet. It learns from the commands you approve.'
          : nothing
        return (
          <Box key={`p-${profile.id}`} flexDirection="column" marginTop={1} borderStyle="round" borderColor={on ? 'success' : 'subtle'} paddingX={1}>
            <Box flexDirection="row" columnGap={1} flexWrap="wrap">
              <Text bold color="claude">{profile.name}</Text>
              {card.state === 'on' && card.unreadable ? <Text color="error">{"◐ on, file can't be read"}</Text> : on && on.missing?.length ? <Text color="error">{`◐ on, ${plural(on.missing.length, 'rule')} missing`}</Text> : on ? <Text color="success">● on</Text> : <Text dimColor>off</Text>}
            </Box>
            {guide ? <Text>{`Use it when ${guide.when}.`}</Text> : null}
            {help && guide ? <Text>{`Claude asks you ${guide.how}. ${guide.why}`}</Text> : null}
            {help ? (
              <Text>{explained}</Text>
            ) : (
              <Box flexDirection="row" columnGap={2} flexWrap="wrap">
                {card.state === 'on' && preview.length ? <Text dimColor>In place:</Text> : null}
                {shown.ask.length ? <Text color="warning" bold>{`? ${plus}${shown.ask.length} ask first`}</Text> : null}
                {shown.deny.length ? <Text color="error" bold>{`✕ ${plus}${shown.deny.length} blocked`}</Text> : null}
                {shown.allow.length ? <Text color="success" bold>{`✓ ${plus}${shown.allow.length} allowed`}</Text> : null}
                {nothing ? <Text dimColor>{nothing}</Text> : null}
              </Box>
            )}
            {already ? <Text dimColor>{already}</Text> : null}
            <Text dimColor>{profile.summary}</Text>
            {preview.length ? Effects(els, `fx-${profile.id}`, [...shown.deny.map(rule => ({ list: 'deny' as const, rule, source: 'local' as const })), ...shown.ask.map(rule => ({ list: 'ask' as const, rule, source: 'local' as const })), ...shown.allow.map(rule => ({ list: 'allow' as const, rule, source: 'local' as const }))], help ? 12 : 4, 0, { mode: startingMode(snap.layers as Layer[]).mode }) : null}
            {/* Shown with ? Explain off too: Careful and Away write on one press, so the first of the rules that press adds are on the card, as written, before it. A narrow pane shows fewer rules and a larger "+N more", never a rule cut off without a count. */}
            {preview.length ? <Text dimColor>{ruleLine(preview, Math.max(40, width * 2))}</Text> : null}
            <Box flexDirection="row" gap={1}>
              {on ? (
                <Button key={`off-${profile.id}`} label={`Turn ${profile.name} off`} onPress={() => removeProfile($, profile.id, false)} />
              ) : (
                <Button key={`on-${profile.id}`} label={`Apply ${profile.name}`} onPress={() => applyProfile($, profile.id, null)} />
              )}
            </Box>
            {profile.id === 'away' ? PhoneBox(els, $, snap, help) : null}
          </Box>
        )
      })}
      <Text dimColor>{cut(`File: ${snap.root}/.claude/settings.local.json`, Math.max(40, width * 2))}</Text>
    </Box>
  )
}

// --- Ask ------------------------------------------------------------------------

function AskView(els: Els, $: $T, mech: Mechanic, acts: ActivityRow[]) {
  const { Box, Text, Button, Input, Markdown } = els
  const lastBlocked = [...acts].reverse().find(r => r.decision !== 'allow')
  return (
    <Box flexDirection="column" marginTop={1}>
      <Input key="ask" placeholder="e.g. Why does Claude keep asking before npm test?" submitLabel="Ask" onSubmit={value => void askMechanic($, value)} />
      <Box flexDirection="row" columnGap={1} flexWrap="wrap">
        <Button key="explain" label="Explain my setup" onPress={() => askMechanic($, 'Explain my setup in plain words: what runs automatically, what asks me, what is blocked, and anything that looks wrong.')} />
        {lastBlocked ? (
          <Button key="why" label="Why was the last action stopped?" onPress={() => askMechanic($, `Why was this call ${lastBlocked.decision === 'deny' ? 'blocked' : 'held for my approval'}: ${lastBlocked.tool} ${JSON.stringify(lastBlocked.subject)}? What should I change, if anything?`)} />
        ) : null}
      </Box>
      {mech.status === 'thinking' ? <Text dimColor>Thinking about: {mech.question}</Text> : null}
      {mech.status === 'done' || mech.status === 'error' ? (
        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>Q: {mech.question}</Text>
          <Markdown text={mech.answer} />
          <Text dimColor>Written by a model from your board. It can be wrong, and it changed nothing.</Text>
        </Box>
      ) : null}
    </Box>
  )
}

// ---------------------------------------------------------------------------
// Commands (also the way in where no pane is drawn: Remote Control, claude -p)
// ---------------------------------------------------------------------------

function lintText(snap: Snapshot): string {
  if (snap.findings.length === 0) return `Breadboard: nothing to check across ${snap.layers.length} settings file(s).`
  const word = { high: 'risky', warn: 'worth a look', info: 'for your information' } as const
  return [
    `Breadboard found ${snap.findings.length} thing(s) to check across ${snap.layers.length} settings file(s):`,
    ...snap.findings.slice(0, 20).map(f => `- [${word[f.severity]}] ${f.title}\n  ${f.detail}`),
  ].join('\n')
}

const HELP = `Breadboard: every setting that controls what Claude may do, on one board.
/breadboard            open the board (or press Open board above the prompt)
/breadboard lint       list the things to check across every settings file
/breadboard why <q>    ask the helper a question about your setup
/breadboard undo       undo Breadboard's last change in this project (asks first if that loosens)`

async function runCommand($: $T, e: { args: string; origin?: unknown }, name: 'pedal' | 'breadboard'): Promise<{ text: string }> {
  const [sub = '', ...rest] = e.args.trim().split(/\s+/)
  if (sub === 'lint') {
    await refresh($, true)
    const snap = await read($, snapAtom)
    return { text: snap ? lintText(snap) : 'Breadboard: no snapshot yet.' }
  }
  if (sub === 'why' || sub === 'ask') {
    const answer = await askMechanic($, rest.join(' '))
    // Labelled, so neither you nor the agent reading this mistakes it for Claude Code's own output.
    return { text: answer ? `Breadboard helper (written by a model; it can be wrong and it changed nothing):\n\n${answer}` : 'Ask a question after "why", e.g. /breadboard why does npm test keep asking?' }
  }
  if (sub === 'undo') {
    // Undo can loosen (it can bring back a rule Breadboard removed), so only a
    // person may run it: typed at the terminal or sent from their phone.
    // A peer session, a channel, a scheduled task or the agent's own
    // tooling cannot.
    const kind = (e.origin as { kind?: string } | undefined)?.kind
    if (kind !== 'composer' && kind !== 'bridge') {
      return { text: 'Breadboard: undo runs only when you type it yourself (or send it from your phone with Remote Control). Use the Undo button on the board.' }
    }
    // "undo confirm" confirms only the undo you were shown; otherwise it shows you first.
    const shown = await read($, confirmAtom)
    const confirmAt = rest[0] === 'confirm' && shown?.kind === 'undo' ? Number(shown.arg) : null
    if (confirmAt !== null) await setPending($, null)
    const message = await undoLast($, confirmAt)
    await refresh($, true)
    if (message) return { text: message }
    const pending = await read($, confirmAtom)
    return { text: `${pending?.text ?? 'This undo loosens your settings.'}\nRun /breadboard undo confirm to go ahead, or press Confirm on the board.` }
  }
  if (sub === 'help') return { text: HELP }
  await refresh($, true)
  await update($, tabAtom, () => (name === 'breadboard' ? 'home' : 'session'))
  const opened = await $.ui.open({ id: PANE, title: 'Loop Pedal', focus: true })
  if (opened.isPlaced) await toTop($)
  if (!opened.isPlaced) {
    const snap = await read($, snapAtom)
    return { text: `${snap ? lintText(snap) : ''}\n\n${HELP}` }
  }
  return { text: name === 'breadboard' ? 'Loop Pedal opened on Breadboard.' : 'Loop Pedal opened.' }
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.command.register({ name: 'pedal', description: 'Open Loop Pedal: the loop Claude runs, and the pedals on each beat' })
    await $.command.register({ name: 'breadboard', description: "Open Breadboard, Loop Pedal's settings board" })
    await refresh($, true).catch(() => undefined)
    await loadChanges($).catch(() => undefined)
    $.clock.every(REFRESH_MS, async () => {
      await refresh($).catch(() => undefined)
    })
    return started
  })

  on('command.run', { command: 'pedal' }, async ($, e) => runCommand($, e, 'pedal'))
  on('command.run', { command: 'breadboard' }, async ($, e) => runCommand($, e, 'breadboard'))

  // A new turn: the loop starts again at beat 1. Subagents' turns don't move it.
  on('turn.start', async ($, e, next) => {
    if (!e.agentId) {
      await setLive($, () => ({ phase: 'prompt', tool: '', subject: '', laps: 0 }))
      try {
        // A turn started without a typed message (a continuation) goes on with the message before it.
        if (!(e.text ?? '').trim()) throw new Error('no message')
        const at = await $.clock.now()
        currentTurn = e.turnId
        await update($, turnsAtom, list => [...list, { id: e.turnId, at, text: messageLine(e.text ?? '', 200) }].slice(-TURNS_MAX))
      } catch {
        // the story is best effort; the turn goes on either way
      }
      try {
        const rec = await read($, recordingAtom)
        if (rec.on && rec.steps.some(st => st.turn === rec.turn)) await update($, recordingAtom, r => ({ ...r, turn: r.turn + 1 }))
      } catch {
        // best effort
      }
    }
    return next(e)
  })

  // Watch every permission decision. Returns core's verdict untouched.
  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    if (e.tool_use_id && !e.op && verdict.decision === 'ask') {
      try {
        const ch = await read($, changesAtom)
        sound($, ch.askSound)
        if (ch.askSpeak) speak($, askLine(askedTo(e.tool, subjectOf(e.tool, e.input))))
      } catch {
        // a sound is best effort; the question is asked either way
      }
    }
    if (e.tool_use_id && !e.op) {
      const checked = cut(subjectOf(e.tool, e.input), 60)
      const open = openCalls.get(e.tool_use_id)
      if (open) open.subject = checked
      await setLive($, live => ({ phase: 'before', tool: e.tool, subject: checked, laps: live.laps }))
      const rec = await read($, recordingAtom).catch(() => null)
      if (rec?.on) await recordStep($, { id: e.tool_use_id, turn: 0, tool: e.tool, ...(e.tool === 'Bash' ? { command: rawSubjectOf(e.input) } : {}), decision: verdict.decision })
    }
    if (e.tool_use_id && !e.op) {
      try {
        await recordDecision($, {
          at: await $.clock.now(),
          id: e.tool_use_id,
          tool: e.tool,
          subject: subjectOf(e.tool, e.input),
          // Friction is judged on the whole raw command, never the trimmed display text.
          ...(e.tool === 'Bash' ? { risk: classifyCommand(rawSubjectOf(e.input)).risk, prefix: commandPrefix(rawSubjectOf(e.input)) } : {}),
          ...(currentTurn ? { turn: currentTurn } : {}),
          decision: verdict.decision,
          rule: verdict.rule,
          hook: verdict.hook,
          setting: verdict.setting,
          reason: verdict.reason,
        })
      } catch {
        // recording is best effort; the verdict stands either way
      }
    }
    return verdict
  }).catch(($, e, next) => next(e)) // an observer never decides: on any failure, core's verdict stands

  // The engine raises tool.run once a call has been allowed and is about to
  // run, and never for a call that was blocked or that you said no to.
  on('tool.run', async ($, e, next) => {
    const open = e.tool_use_id ? openCalls.get(e.tool_use_id) : undefined
    const subject = cut(subjectOf(e.tool, e), 60)
    if (open) {
      open.allowed = true
      open.subject = subject
    }
    await setLive($, live => ({ phase: 'tool', tool: e.tool, subject, laps: live.laps }))
    const answer = await next(e)
    if (open) open.answered = answer?.deny === undefined
    return answer
  })

  // Follow one call from start to finish. What the line and History say of it:
  //
  //   let start (tool.run)   the run came back    line          counted as run   if you were asked
  //   no                     -                    was refused   no               you said no
  //   yes                    a refusal            was refused   no               you said yes · then refused
  //   yes                    a result or error    finished      yes              you said yes
  //
  // A call that something beneath answered with no tool.run at all counts as run unless the answer is a refusal or an error.
  on('tool.call', async ($, e, next) => {
    const id = e.tool_use_id
    // Every line names this call, not whichever call was checked last: calls can overlap.
    const sent = cut(subjectOf(e.tool, e), 60)
    const open: OpenCall = { allowed: false, answered: false }
    if (id) openCalls.set(id, open)
    try {
      await setLive($, live => ({ phase: 'before', tool: e.tool, subject: sent, laps: live.laps }))
      let answer
      try {
        answer = await next(e)
      } catch (error) {
        // The call broke on the way. If it had been let start, the question was still answered yes.
        if (open.allowed) await recordOutcome($, id, 'ran').catch(() => {})
        throw error
      }
      // The call as it was checked or let through: a script may have rewritten what Claude sent.
      const subject = open.subject ?? sent
      const counted = open.allowed ? open.answered : answer?.deny === undefined && answer?.isError !== true
      await setLive($, live => (counted ? { phase: 'after', tool: e.tool, subject, laps: live.laps + 1 } : { phase: 'before', tool: e.tool, subject, laps: live.laps, refused: true }))
      try {
        // History keeps your answer; the recorder keeps whether the call ran.
        await recordOutcome($, id, open.allowed || counted ? 'ran' : 'refused')
        if (!counted) await markStopped($, id)
        await recordStepOutcome($, id, counted ? 'ran' : 'refused')
      } catch {
        // best effort
      }
      return answer
    } finally {
      // Forgotten only now, with the outcome written: a turn ending before this must not read the call as unanswered.
      if (id) openCalls.delete(id)
    }
  }).catch(($, e, next) => next(e)) // replays the call's own result if it already ran; never blocks

  // Asks that never reached a tool call by the end of the turn were refused.
  on('turn.complete', async ($, e, next) => {
    if (!(e as { agentId?: string }).agentId) {
      await setLive($, live => ({ ...live, phase: 'finish' }))
      // A turn you interrupted makes no sound: it is not Claude handing back.
      if (!(e as { isAborted?: boolean }).isAborted) try {
        const ch = await read($, changesAtom)
        sound($, ch.doneSound)
        if (ch.doneSpeak) speak($, DONE_LINE)
      } catch {
        // a sound is best effort
      }
    }
    try {
      const list = await read($, activityAtom)
      for (const r of list) {
        // Any loop's turn end comes through here (a helper agent's too), so a call still waiting for its answer is left alone.
        if (r.decision === 'ask' && !r.outcome && r.id && r.tool === 'Bash' && !openCalls.has(r.id)) await recordOutcome($, r.id, 'refused')
      }
    } catch {
      // best effort
    }
    return next(e)
  })

  // A one-line band above the prompt: the board's state, and a button to open it.
  // Drawing reads only atoms, so it costs nothing while you type.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const snap = await read($, snapAtom)
    if (!snap) return next(e)
    const pending = await read($, confirmAtom)
    const live = await read($, liveAtom)
    const rec = await read($, recordingAtom)
    const playingNames = Object.values(snap.playing ?? {}).map(x => x.name)
    const { Box, Text, Button } = $.ui.resolve(e)
    const toCheck = snap.findings.filter(f => f.severity !== 'info').length
    const active = Object.keys(snap.profiles).map(id => PROFILES.find(x => x.id === id)?.name ?? id)
    const isWorking = live.phase !== 'idle' && live.phase !== 'finish'
    const beat = { idle: '', prompt: 'Receive · on your message', before: 'Gate · before a tool', tool: `Act · ${ACT_INFO[actClassOf(live.tool)].name} · running ${live.tool}`, after: 'Check · after a tool', finish: '' }[live.phase]
    return (
      <Box flexDirection="row" columnGap={1} flexWrap="wrap">
        <Text bold color="claude">Loop Pedal</Text>
        <Text color={isWorking ? 'claude' : undefined} dimColor={!isWorking}>{isWorking ? `● ${beat}` : '○ idle'}</Text>
        {rec.on ? <Text color="error">· ● recording</Text> : null}
        {playingNames.length ? <Text color="success">{`· ▶ ${playingNames.join(', ')}`}</Text> : null}
        {toCheck ? <Text color="warning">{`· ${toCheck} thing${toCheck === 1 ? '' : 's'} to check`}</Text> : null}
        {active.length ? <Text dimColor>· {active.join(' and ')} on</Text> : null}
        {pending ? <Text color="warning">· a change is waiting for your Confirm</Text> : null}
        <Button key="bb-open" label="Open" onPress={() => openBoard($)} />
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    // Draw to the width the pane really has: a docked side panel can be 38 columns.
    const width = Math.max(24, (e.props.bodyColumns ?? 80) - 2)
    const tab = await read($, tabAtom)
    const snap = await read($, snapAtom)
    const acts = await read($, activityAtom)
    const turns = await read($, turnsAtom)
    const changes = await read($, changesAtom)
    const pending = await read($, confirmAtom)
    const notice = await read($, noticeAtom)
    const mech = await read($, mechanicAtom)
    const live = await read($, liveAtom)
    const rec = await read($, recordingAtom)
    const draft = await read($, draftAtom)
    const help = await read($, helpAtom)

    if (!snap) return <Text dimColor>Reading your settings…</Text>

    drawsPictures = PICTURE_SURFACES.has(e.surface)
    const body =
      tab === 'session' ? SessionView(els, snap, live, acts, turns, width, help)
      : tab === 'changes' ? ChangesView(els, $, snap, changes, width, help)
      : tab === 'loop' ? LoopView(els, $, snap, live, rec, draft, width, help, acts)
      : tab === 'board' ? SettingsView(els, $, snap, width, help)
      : tab === 'lint' ? CheckView(els, $, snap, help)
      : tab === 'activity' ? HistoryView(els, $, snap, acts, width, help)
      : tab === 'profiles' ? PresetsView(els, $, snap, width, help)
      : tab === 'mechanic' ? AskView(els, $, mech, acts)
      : StartView(els, $, snap, help, changes)

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" columnGap={1} flexWrap="wrap">
          <Text bold color="claude">Loop Pedal</Text>
          <Button key="refresh" label="Refresh" dimColor onPress={() => refresh($, true)} />
          <Button key="undo" label={drawsPictures ? 'Undo last change' : 'Undo'} dimColor onPress={() => pressUndo($)} />
          <Button key="help" label={help ? '? Hide explanations' : '? Explain'} dimColor={!help} onPress={() => update($, helpAtom, v => !v)} />
        </Box>
        <Text dimColor>{cut(snap.root, width)}</Text>
        {TabBar(els, $, tab, snap, acts)}
        {pending ? (
          <Box flexDirection="column" borderStyle="round" borderColor="warning" paddingX={1}>
            <Text color="warning">{pending.text}</Text>
            <Box flexDirection="row" gap={1}>
              <Button key="confirm" label="Confirm" onPress={() => confirmPending($)} />
              <Button key="cancel" label="Cancel" onPress={() => cancelPending($)} />
            </Box>
          </Box>
        ) : notice ? (
          <Text dimColor>{notice}</Text>
        ) : null}
        {tab === 'loop' && !drawsPictures && !help ? null : (
          <Box marginTop={1}>
            <Text dimColor>{help ? TAB_LEAD[tab] : TAB_SHORT[tab]}</Text>
          </Box>
        )}
        {body}
      </Box>
    )
  })
}

// Exported for tests.
export { commandPrefix }
