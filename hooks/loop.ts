// Loop Pedal's pedal engine: pure logic, no I/O.
//
// A turn with Claude is a loop of beats: you send a message, then for each
// tool Claude uses there is a "before" and an "after", and finally Claude
// finishes. A pedal is something you want to happen on a beat (run a command
// after edits, remind Claude of something when you send a message). A loop is
// a named set of pedals. Playing a loop writes its pedals into this project's
// settings.local.json as ordinary Claude Code hooks; stopping it takes out
// exactly the ones it added.
//
// Hook facts this relies on are in HOOKS-NOTES.md (from code.claude.com/docs/en/hooks).
//
// Everything that comes back from Breadboard's store (loops, play records,
// undo entries) is untrusted: it is rebuilt here from checked fields, and a
// hook is only ever written if a valid pedal would produce exactly it.

import { classifyCommand, hookId, removeHook, restoreHook } from './engine'
import type { HookHandler, HookItem, Layer, Risk } from './engine'

// ---------------------------------------------------------------------------
// Beats
// ---------------------------------------------------------------------------

export type BeatId = 'start' | 'prompt' | 'before' | 'tool' | 'after' | 'finish'

/** The beats of a session, in the order they happen. `tool` has no hook of its own. */
export const BEATS: readonly { id: BeatId; label: string; event: string | null; repeats: boolean }[] = [
  { id: 'start', label: 'When a session starts', event: 'SessionStart', repeats: false },
  { id: 'prompt', label: 'When you send a message', event: 'UserPromptSubmit', repeats: false },
  { id: 'before', label: 'Before a tool runs', event: 'PreToolUse', repeats: true },
  { id: 'tool', label: 'The tool runs', event: null, repeats: true },
  { id: 'after', label: 'After a tool runs', event: 'PostToolUse', repeats: true },
  { id: 'finish', label: 'When Claude finishes', event: 'Stop', repeats: false },
]

/** The tools that change files, as hook matchers name them (docs: Edit, Write, NotebookEdit). */
export const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit'] as const
export const EDIT_MATCHER = EDIT_TOOLS.join('|')
/** Tools a recording counts as an edit (MultiEdit too, in case a build still has it). */
const RECORDED_EDIT_TOOLS = new Set<string>([...EDIT_TOOLS, 'MultiEdit'])

/** Plain words for the hook events that aren't one of the beats. */
const OTHER_EVENT_LABEL: Record<string, string> = {
  PostToolUseFailure: 'After a tool fails',
  PermissionRequest: 'When Claude asks for permission',
  PermissionDenied: 'When a permission is denied',
  Notification: 'When Claude sends a notification',
  SubagentStart: 'When a helper agent starts',
  SubagentStop: 'When a helper agent finishes',
  PreCompact: 'Before the conversation is shortened',
  PostCompact: 'After the conversation is shortened',
  SessionEnd: 'When a session ends',
}

/**
 * Where an existing settings hook sits in the loop, so the Loop view can
 * place every hook. `detail` narrows a tool beat ("for edits", "for Bash").
 */
export function beatOf(event: string, matcher: string): { beat: BeatId | 'other'; label: string; detail?: string } {
  const m = matcher.trim()
  const forTools = m && m !== '*' ? (sameTools(m, EDIT_TOOLS) ? 'for edits' : `for ${m}`) : undefined
  switch (event) {
    case 'SessionStart':
      return { beat: 'start', label: 'When a session starts', detail: m && m !== '*' ? `on ${m}` : undefined }
    case 'UserPromptSubmit':
      return { beat: 'prompt', label: 'When you send a message' }
    case 'PreToolUse':
      return { beat: 'before', label: 'Before a tool runs', detail: forTools }
    case 'PostToolUse':
      return { beat: 'after', label: 'After a tool runs', detail: forTools }
    case 'Stop':
      return { beat: 'finish', label: 'When Claude finishes' }
    default:
      return { beat: 'other', label: OTHER_EVENT_LABEL[event] ?? event }
  }
}

function sameTools(matcher: string, tools: readonly string[]): boolean {
  const parts = matcher.split('|').map(s => s.trim()).filter(Boolean).sort()
  return parts.length === tools.length && [...tools].sort().every((t, i) => parts[i] === t)
}

// ---------------------------------------------------------------------------
// Pedals
// ---------------------------------------------------------------------------

export type RunBeat = 'after-edit' | 'finish' | 'start'
export type RemindBeat = 'prompt' | 'start'
export type PedalBeat = RunBeat | RemindBeat

export type Pedal =
  | { kind: 'run'; beat: RunBeat; command: string }
  | { kind: 'remind'; beat: RemindBeat; note: string }

/** A Claude Code hook as a settings file holds it, made from one pedal. */
export type LoopHook = { event: string; matcher: string; handler: { type: 'command'; command: string; timeout: number } }

/** Where each pedal beat goes in settings, and how long its hook may run (seconds). */
export const PEDAL_BEAT: Record<PedalBeat, { label: string; event: string; matcher: string }> = {
  'after-edit': { label: 'After Claude edits a file', event: 'PostToolUse', matcher: EDIT_MATCHER },
  finish: { label: 'When Claude finishes', event: 'Stop', matcher: '' },
  start: { label: 'When a session starts', event: 'SessionStart', matcher: '' },
  prompt: { label: 'When you send a message', event: 'UserPromptSubmit', matcher: '' },
}

/** Explicit timeouts, in seconds (the hook `timeout` field's unit). */
export const PEDAL_TIMEOUT = { remind: 10, run: { start: 30, 'after-edit': 60, finish: 120 } } as const

export const MAX_COMMAND = 300
export const MAX_NOTE = 300
export const MAX_NAME = 40
export const MAX_PEDALS = 12

/**
 * Words a run pedal's command may contain: letters, digits and `-_./:=@,+%`,
 * joined by `&&`. No quotes, pipes, redirects, `;`, `$`, backticks, globs or
 * brackets: the command means the same in sh, Git Bash and PowerShell 7,
 * and wrapping it in `|| exit 1` can't be escaped.
 */
const PLAIN_WORD = /^[A-Za-z0-9_\-./:=@,+%]+$/

/** The risks a pedal may run without asking: never risky or never-auto commands. */
const PEDAL_RISKS: ReadonlySet<Risk> = new Set<Risk>(['safe', 'routine', 'runs-code'])

/** Is this a command a run pedal may hold? Checked on the raw command, before wrapping. */
export function checkRunCommand(raw: unknown): { ok: true; command: string; risk: Risk } | { ok: false; reason: string } {
  if (typeof raw !== 'string') return { ok: false, reason: 'not a command' }
  const command = raw.trim().replace(/[ \t]+/g, ' ')
  if (!command) return { ok: false, reason: 'empty command' }
  if (/[\r\n]/.test(raw)) return { ok: false, reason: 'more than one line' }
  if (command.length > MAX_COMMAND) return { ok: false, reason: `longer than ${MAX_COMMAND} characters` }
  const words = command.split(' ')
  for (const w of words) {
    if (w === '&&') continue
    if (!PLAIN_WORD.test(w)) return { ok: false, reason: `uses shell syntax Loop Pedal doesn't play: ${w}` }
  }
  if (words[0] === '&&' || words.at(-1) === '&&' || words.some((w, i) => w === '&&' && words[i + 1] === '&&')) {
    return { ok: false, reason: 'an "&&" with nothing on one side' }
  }
  const c = classifyCommand(command)
  if (!PEDAL_RISKS.has(c.risk)) return { ok: false, reason: `${c.risk === 'never' ? 'never run without asking' : 'risky'}: ${c.why}` }
  return { ok: true, command, risk: c.risk }
}

/** Is this a note a remind pedal may hold? One line, printable, not too long. */
export function checkNote(raw: unknown): { ok: true; note: string } | { ok: false; reason: string } {
  if (typeof raw !== 'string') return { ok: false, reason: 'not text' }
  if (/[\r\n]/.test(raw)) return { ok: false, reason: 'more than one line' }
  // Control characters (and DEL) never belong in a note.
  if (/[\u0000-\u001f\u007f]/.test(raw)) return { ok: false, reason: 'contains control characters' }
  const note = raw.trim()
  if (!note) return { ok: false, reason: 'empty note' }
  if (note.length > MAX_NOTE) return { ok: false, reason: `longer than ${MAX_NOTE} characters` }
  return { ok: true, note }
}

/** One argument for sh: single-quoted, with each ' written as '\''. Nothing inside is special. */
export function shellQuote(text: string): string {
  return `'${text.replace(/'/g, `'\\''`)}'`
}

const RUN_SUFFIX = ' || exit 1'
const REMIND_PREFIX = `printf '%s\\n' `

/**
 * The hook a pedal becomes. A run pedal's exit code is folded to 0 or 1, so
 * no command can block your prompt, feed its errors to Claude, or keep Claude
 * from stopping (exit 2 would do all three, depending on the beat).
 */
export function toHook(p: Pedal): LoopHook {
  const where = PEDAL_BEAT[p.beat]
  if (p.kind === 'remind') {
    return { event: where.event, matcher: where.matcher, handler: { type: 'command', command: `${REMIND_PREFIX}${shellQuote(p.note)}`, timeout: PEDAL_TIMEOUT.remind } }
  }
  return { event: where.event, matcher: where.matcher, handler: { type: 'command', command: `${p.command}${RUN_SUFFIX}`, timeout: PEDAL_TIMEOUT.run[p.beat] } }
}

/** A stored pedal is untrusted: rebuild it from checked fields, or say why not. */
export function checkPedal(x: unknown): { pedal: Pedal } | { reason: string } {
  const o = (x ?? {}) as Record<string, unknown>
  if (o.kind === 'run') {
    if (o.beat !== 'after-edit' && o.beat !== 'finish' && o.beat !== 'start') return { reason: 'a run pedal on a beat it cannot use' }
    const c = checkRunCommand(o.command)
    if (!c.ok) return { reason: `${typeof o.command === 'string' ? o.command.slice(0, 60) : 'command'}: ${c.reason}` }
    return { pedal: { kind: 'run', beat: o.beat, command: c.command } }
  }
  if (o.kind === 'remind') {
    if (o.beat !== 'prompt' && o.beat !== 'start') return { reason: 'a reminder on a beat it cannot use' }
    const n = checkNote(o.note)
    if (!n.ok) return { reason: `reminder: ${n.reason}` }
    return { pedal: { kind: 'remind', beat: o.beat, note: n.note } }
  }
  return { reason: 'not a pedal Loop Pedal knows' }
}

/** The pedal a settings hook was made from, if a pedal could have made exactly it; else null. */
export function pedalOfHook(h: { event: string; matcher: string; handler: HookHandler }): Pedal | null {
  if ((h.handler.type ?? 'command') !== 'command' || typeof h.handler.command !== 'string' || h.handler.if !== undefined) return null
  const cmd = h.handler.command
  const beats = (Object.keys(PEDAL_BEAT) as PedalBeat[]).filter(b => PEDAL_BEAT[b].event === h.event && PEDAL_BEAT[b].matcher === h.matcher)
  for (const beat of beats) {
    if (cmd.startsWith(REMIND_PREFIX) && (beat === 'prompt' || beat === 'start')) {
      const note = unquoteOne(cmd.slice(REMIND_PREFIX.length))
      if (note === null) continue
      const p = checkPedal({ kind: 'remind', beat, note })
      if ('pedal' in p && toHook(p.pedal).handler.command === cmd) return p.pedal
    }
    if (cmd.endsWith(RUN_SUFFIX) && (beat === 'after-edit' || beat === 'finish' || beat === 'start')) {
      const p = checkPedal({ kind: 'run', beat, command: cmd.slice(0, -RUN_SUFFIX.length) })
      if ('pedal' in p && toHook(p.pedal).handler.command === cmd) return p.pedal
    }
  }
  return null
}

/** Read back one shellQuote()d argument; null if the text is anything else. */
function unquoteOne(text: string): string | null {
  if (!text.startsWith("'") || !text.endsWith("'")) return null
  const body = text.slice(1, -1)
  const parts = body.split(`'\\''`)
  if (parts.some(p => p.includes("'"))) return null
  return parts.join("'")
}

export function pedalText(p: Pedal): string {
  return p.kind === 'run' ? `${PEDAL_BEAT[p.beat].label}: run ${p.command}` : `${PEDAL_BEAT[p.beat].label}: remind Claude "${p.note}"`
}

const pedalKey = (p: Pedal): string => JSON.stringify(toHook(p))

// ---------------------------------------------------------------------------
// Loops
// ---------------------------------------------------------------------------

export type Loop = { id: string; name: string; pedals: Pedal[] }

const LOOP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/

/** A name in plain text: letters, digits, spaces and light punctuation. */
export function checkName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.replace(/\s+/g, ' ').trim()
  if (!name || name.length > MAX_NAME) return null
  if (!/^[\p{L}\p{N} .,'&!?()+:/_-]+$/u.test(name)) return null
  return name
}

/**
 * A stored loop is untrusted. Rebuild it from checked fields: the id and name
 * must be valid or the loop is refused; pedals that fail a check are dropped,
 * each with a reason, as are duplicates and any past the twelfth.
 */
export function parseLoop(x: unknown): { loop: Loop; dropped: string[] } | null {
  const o = (x ?? {}) as Record<string, unknown>
  if (typeof o.id !== 'string' || !LOOP_ID.test(o.id)) return null
  const name = checkName(o.name)
  if (!name) return null
  const dropped: string[] = []
  const pedals: Pedal[] = []
  const seen = new Set<string>()
  for (const raw of Array.isArray(o.pedals) ? o.pedals : []) {
    const r = checkPedal(raw)
    if ('reason' in r) {
      dropped.push(r.reason)
      continue
    }
    const key = pedalKey(r.pedal)
    if (seen.has(key)) {
      dropped.push(`duplicate: ${pedalText(r.pedal)}`)
      continue
    }
    if (pedals.length >= MAX_PEDALS) {
      dropped.push(`over ${MAX_PEDALS} pedals: ${pedalText(r.pedal)}`)
      continue
    }
    seen.add(key)
    pedals.push(r.pedal)
  }
  return { loop: { id: o.id, name, pedals }, dropped }
}

/** The hooks a loop stands for, checked again: the play path calls this, never toHook on stored data directly. */
export function loopHooks(x: unknown): { hooks: LoopHook[]; pedals: Pedal[]; dropped: string[] } | null {
  const parsed = parseLoop(x)
  if (!parsed) return null
  return { hooks: parsed.loop.pedals.map(toHook), pedals: parsed.loop.pedals, dropped: parsed.dropped }
}

// ---------------------------------------------------------------------------
// Recording -> suggested pedals
// ---------------------------------------------------------------------------

export type Step = {
  turn: number
  tool: string
  /** The raw Bash command, for Bash steps. */
  command?: string
  decision: 'allow' | 'ask' | 'deny'
  outcome?: 'ran' | 'refused'
}

export type Suggestion = { pedal: Pedal; reason: string; turns: number }

/**
 * Turn what happened during a recording into pedals to offer. Only Bash
 * commands that actually ran are considered, only ones a run pedal may hold
 * (the classifier gates out anything risky), and each exact command is
 * offered once. A suggestion is only a proposal: the person keeps it or not.
 */
export function suggestPedals(steps: readonly Step[]): { suggestions: Suggestion[]; skipped: { command: string; reason: string }[] } {
  const turns = new Map<number, Step[]>()
  for (const s of steps) {
    if (!s || typeof s.turn !== 'number' || typeof s.tool !== 'string') continue
    turns.set(s.turn, [...(turns.get(s.turn) ?? []), s])
  }
  const tally = new Map<string, { afterEdit: Set<number>; last: Set<number>; seen: Set<number> }>()
  const skipped = new Map<string, string>()
  for (const [turn, list] of turns) {
    const ran = (s: Step) => s.decision === 'allow' ? s.outcome !== 'refused' : s.decision === 'ask' && s.outcome === 'ran'
    const bashRan = list.filter(s => s.tool === 'Bash' && typeof s.command === 'string' && ran(s))
    const lastBash = bashRan.at(-1)
    let edited = false
    for (const s of list) {
      if (RECORDED_EDIT_TOOLS.has(s.tool) && s.decision !== 'deny' && s.outcome !== 'refused') edited = true
      if (!bashRan.includes(s)) continue
      const check = checkRunCommand(s.command)
      const command = (s.command ?? '').trim()
      if (!check.ok) {
        skipped.set(command, check.reason)
        continue
      }
      const t = tally.get(check.command) ?? { afterEdit: new Set<number>(), last: new Set<number>(), seen: new Set<number>() }
      t.seen.add(turn)
      if (edited) t.afterEdit.add(turn)
      else if (s === lastBash) t.last.add(turn)
      tally.set(check.command, t)
    }
  }
  const total = turns.size
  const suggestions: Suggestion[] = []
  for (const [command, t] of tally) {
    if (t.afterEdit.size === 0 && t.last.size === 0) {
      skipped.set(command, 'ran in the middle of a turn, not on a beat')
      continue
    }
    const beat: RunBeat = t.afterEdit.size >= t.last.size ? 'after-edit' : 'finish'
    const n = beat === 'after-edit' ? t.afterEdit.size : t.last.size
    const reason = beat === 'after-edit'
      ? `ran after Claude edited files in ${n} of ${total} turn${total === 1 ? '' : 's'}`
      : `ran last in ${n} of ${total} turn${total === 1 ? '' : 's'}`
    suggestions.push({ pedal: { kind: 'run', beat, command }, reason, turns: n })
  }
  suggestions.sort((a, b) => b.turns - a.turns)
  return { suggestions, skipped: [...skipped].map(([command, reason]) => ({ command, reason })) }
}

// ---------------------------------------------------------------------------
// Playing and stopping, with ownership
// ---------------------------------------------------------------------------

/**
 * What the store keeps while a loop plays in a project: the pedals it stands
 * for, and the ones whose hooks it actually wrote (a hook that was already
 * in the file stays yours when the loop stops).
 */
export type PlayRecord = { name: string; pedals: Pedal[]; added: Pedal[]; at: number }

/** A stored play record is untrusted: rebuild every pedal, keep `added` within `pedals`. */
export function sanitisePlayRecord(x: unknown): PlayRecord | null {
  const o = (x ?? {}) as Record<string, unknown>
  const name = checkName(o.name)
  if (!name || typeof o.at !== 'number' || !Number.isFinite(o.at)) return null
  const rebuild = (list: unknown): Pedal[] => {
    const out: Pedal[] = []
    const seen = new Set<string>()
    for (const raw of Array.isArray(list) ? list : []) {
      const r = checkPedal(raw)
      if ('pedal' in r && !seen.has(pedalKey(r.pedal)) && out.length < MAX_PEDALS) {
        seen.add(pedalKey(r.pedal))
        out.push(r.pedal)
      }
    }
    return out
  }
  const pedals = rebuild(o.pedals)
  const own = new Set(pedals.map(pedalKey))
  const added = rebuild(o.added).filter(p => own.has(pedalKey(p)))
  return { name, pedals, added, at: o.at }
}

type Settings = Record<string, unknown>

/** Is this hook (same event, matcher group and command) in the settings object? */
export function hasHook(settings: Settings, h: LoopHook): boolean {
  const groups = ((settings.hooks as Record<string, unknown> | undefined) ?? {})[h.event]
  if (!Array.isArray(groups)) return false
  return groups.some(g => {
    const group = (g ?? {}) as { matcher?: unknown; hooks?: unknown }
    if ((typeof group.matcher === 'string' ? group.matcher : '') !== h.matcher || !Array.isArray(group.hooks)) return false
    return group.hooks.some(x => {
      const handler = (x ?? {}) as HookHandler
      return (handler.type ?? 'command') === 'command' && handler.command === h.handler.command && handler.if === undefined
    })
  })
}

function asItem(h: LoopHook): HookItem {
  return { kind: 'hook', id: hookId('local', h.event, h.matcher, h.handler), source: 'local', event: h.event, matcher: h.matcher, handler: h.handler, group: 0, index: 0 }
}

function addHook(settings: Settings, h: LoopHook): Settings {
  return restoreHook(settings, { ...asItem(h), parkedAt: 0 })
}

function dropHook(settings: Settings, h: LoopHook): Settings | null {
  return removeHook(settings, asItem(h))
}

/**
 * Play a loop: add each of its hooks that isn't already in the file. The
 * stored loop is checked again here. Returns null when the loop itself is
 * invalid; `dropped` names pedals that failed a check and were left out.
 */
export function playLoop(settings: Settings, loopRaw: unknown, at: number): { next: Settings; record: PlayRecord; added: LoopHook[]; already: LoopHook[]; dropped: string[] } | null {
  const parsed = parseLoop(loopRaw)
  if (!parsed) return null
  let next = settings
  const added: Pedal[] = []
  const already: LoopHook[] = []
  for (const p of parsed.loop.pedals) {
    const h = toHook(p)
    if (hasHook(next, h)) {
      already.push(h)
      continue
    }
    next = addHook(next, h)
    added.push(p)
  }
  return {
    next,
    record: { name: parsed.loop.name, pedals: parsed.loop.pedals, added, at },
    added: added.map(toHook),
    already,
    dropped: parsed.dropped,
  }
}

/**
 * Stop a loop: remove the hooks it wrote, except ones another playing loop
 * also stands for. Those stay in the file and are handed over: the caller
 * adds each to that loop's `added`, so stopping it later removes them.
 * A hook that was already in the file when the loop started is never touched.
 */
export function stopLoop(
  settings: Settings,
  recordRaw: unknown,
  others: Readonly<Record<string, unknown>>,
): { next: Settings; removed: LoopHook[]; kept: { hook: LoopHook; reason: string; handTo?: string }[] } | null {
  const record = sanitisePlayRecord(recordRaw)
  if (!record) return null
  const claim = new Map<string, string>()
  for (const [id, raw] of Object.entries(others)) {
    const other = sanitisePlayRecord(raw)
    if (!other) continue
    for (const p of other.pedals) if (!claim.has(pedalKey(p))) claim.set(pedalKey(p), id)
  }
  let next = settings
  const removed: LoopHook[] = []
  const kept: { hook: LoopHook; reason: string; handTo?: string }[] = []
  for (const p of record.added) {
    const h = toHook(p)
    const owner = claim.get(pedalKey(p))
    if (owner) {
      kept.push({ hook: h, reason: `another playing loop (${owner}) uses it too`, handTo: owner })
      continue
    }
    const out = dropHook(next, h)
    if (out === null) {
      kept.push({ hook: h, reason: 'already gone from the file' })
      continue
    }
    next = out
    removed.push(h)
  }
  return { next, removed, kept }
}

/** The pedals of a playing loop whose hooks are no longer in the file. */
export function missingPedals(settings: Settings, recordRaw: unknown): Pedal[] {
  const record = sanitisePlayRecord(recordRaw)
  if (!record) return []
  return record.pedals.filter(p => !hasHook(settings, toHook(p)))
}

/**
 * Findings for the To check tab, in the shape engine.lint() uses: a playing
 * loop whose hooks were switched off or removed since it started.
 */
export function loopFindings(
  local: Layer | undefined,
  records: Readonly<Record<string, unknown>>,
): { id: string; severity: 'warn'; title: string; detail: string; itemIds: string[] }[] {
  const settings = local?.settings ?? {}
  const out: { id: string; severity: 'warn'; title: string; detail: string; itemIds: string[] }[] = []
  for (const [id, raw] of Object.entries(records)) {
    const record = sanitisePlayRecord(raw)
    if (!record) continue
    const gone = missingPedals(settings, record)
    if (gone.length === 0) continue
    out.push({
      id: `loop-missing:${id}`,
      severity: 'warn',
      title: `Loop "${record.name}" is playing, but ${gone.length} of its pedals ${gone.length === 1 ? 'is' : 'are'} gone`,
      detail: `Switched off or removed since it started: ${gone.map(pedalText).join('; ')}. Stop the loop and play it again to put them back.`,
      itemIds: [],
    })
  }
  return out
}

// ---------------------------------------------------------------------------
// Undo for several hooks at once
// ---------------------------------------------------------------------------

/**
 * One edit that added or removed a loop's hooks. Undoing `add-hooks` removes
 * them; undoing `remove-hooks` writes them back, which always asks first.
 */
export type HooksOp = { kind: 'add-hooks' | 'remove-hooks'; hooks: LoopHook[] }

/**
 * A stored op is untrusted. Every hook must be one a valid pedal would make,
 * byte for byte; anything else is dropped. An op left with no hooks is refused.
 */
export function parseHooksOp(x: unknown): HooksOp | null {
  const o = (x ?? {}) as Record<string, unknown>
  if (o.kind !== 'add-hooks' && o.kind !== 'remove-hooks') return null
  if (!Array.isArray(o.hooks)) return null
  const hooks: LoopHook[] = []
  const seen = new Set<string>()
  for (const raw of o.hooks.slice(0, MAX_PEDALS * 4)) {
    const h = (raw ?? {}) as Record<string, unknown>
    const handler = h.handler as HookHandler | undefined
    if (typeof h.event !== 'string' || typeof h.matcher !== 'string' || !handler || typeof handler !== 'object' || Array.isArray(handler)) continue
    const pedal = pedalOfHook({ event: h.event, matcher: h.matcher, handler })
    if (!pedal) continue
    const rebuilt = toHook(pedal)
    const key = JSON.stringify(rebuilt)
    if (seen.has(key)) continue
    seen.add(key)
    hooks.push(rebuilt)
  }
  return hooks.length ? { kind: o.kind, hooks } : null
}

/** What undoing the op does, every hook named in full. Writing hooks back always asks. */
export function describeHooksOp(op: HooksOp): { loosens: boolean; text: string } {
  const list = op.hooks.map(h => {
    const p = pedalOfHook(h)
    return p ? pedalText(p) : `${h.event}${h.matcher ? ` [${h.matcher}]` : ''} → ${h.handler.command}`
  })
  if (op.kind === 'add-hooks') return { loosens: false, text: `removes ${list.length} pedal hook(s): ${list.join('; ')}` }
  return { loosens: true, text: `writes back ${list.length} hook(s) that run with your permissions: ${list.join('; ')}` }
}

/** The settings with the op undone, against the file as it is now; null when there's nothing left to undo. */
export function invertHooksOp(settings: Settings, op: HooksOp): Settings | null {
  let next = settings
  let changed = false
  for (const h of op.hooks) {
    if (op.kind === 'add-hooks') {
      const out = dropHook(next, h)
      if (out) {
        next = out
        changed = true
      }
    } else if (!hasHook(next, h)) {
      next = addHook(next, h)
      changed = true
    }
  }
  return changed ? next : null
}
