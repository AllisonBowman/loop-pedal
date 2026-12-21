// Breadboard, drawn: the pictures that stand in for paragraphs on the surfaces
// that draw an Svg (the Desktop app, VS Code, the phones). The terminal keeps
// short coloured rows instead.
//
// As in loopsvg.ts, only fixed words and whole numbers go into the markup.
// Rules, commands, paths, loop names and mode names never do, so nothing a
// settings file says can change a drawing or reach inside it. Every state is
// carried by a shape or a word as well as a colour.

import { ACT_CLASSES, ACT_INFO } from './ontology'
import type { ActTally } from './ontology'

const W = 340

const STYLE = `
.panel{fill:#faf9f5;stroke:#e8e6dc}
.card{fill:#ffffff;stroke:#d9d6cc}
.off{fill:none;stroke:#d9d6cc;stroke-dasharray:4 3}
.t{fill:#141413;font:600 12px system-ui,-apple-system,'Segoe UI',sans-serif}
.s{fill:#6b6961;font:400 11px system-ui,-apple-system,'Segoe UI',sans-serif}
.xs{fill:#6b6961;font:400 10px system-ui,-apple-system,'Segoe UI',sans-serif}
.big{fill:#141413;font:700 22px system-ui,-apple-system,'Segoe UI',sans-serif}
.num{fill:#141413;font:700 14px system-ui,-apple-system,'Segoe UI',sans-serif}
.line{fill:none;stroke:#b0aea5;stroke-width:2}
.head{fill:#b0aea5}
.track{fill:#e8e6dc}
.ok{fill:#2f7d4f}.ask{fill:#b26a00}.no{fill:#c0392b}.fyi{fill:#3b6ea8}.brand{fill:#d97757}.mute{fill:#b0aea5}
.ok-l{stroke:#2f7d4f}.ask-l{stroke:#b26a00}.no-l{stroke:#c0392b}.fyi-l{stroke:#3b6ea8}.brand-l{stroke:#d97757}.mute-l{stroke:#b0aea5}
.ok-t{fill:#2f7d4f}.ask-t{fill:#b26a00}.no-t{fill:#c0392b}.fyi-t{fill:#3b6ea8}.brand-t{fill:#c6613f}.mute-t{fill:#6b6961}
.tint{opacity:.13}
.ink{fill:none;stroke:#ffffff;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.inkf{fill:#ffffff}
.hollow{fill:#faf9f5;stroke-width:2}
@media (prefers-color-scheme: dark){
.panel{fill:#262624;stroke:#3d3d3a}
.card{fill:#30302e;stroke:#4a4945}
.off{stroke:#4a4945}
.t,.big,.num{fill:#faf9f5}
.s,.xs{fill:#a6a39b}
.line{stroke:#6b6961}
.head{fill:#6b6961}
.track{fill:#3d3d3a}
.ok{fill:#5fb37f}.ask{fill:#e0a458}.no{fill:#e5746a}.fyi{fill:#7aa7d9}.mute{fill:#6b6961}
.ok-l{stroke:#5fb37f}.ask-l{stroke:#e0a458}.no-l{stroke:#e5746a}.fyi-l{stroke:#7aa7d9}.mute-l{stroke:#6b6961}
.ok-t{fill:#6cc08b}.ask-t{fill:#e0a458}.no-t{fill:#e5746a}.fyi-t{fill:#7aa7d9}.brand-t{fill:#e08a6d}.mute-t{fill:#a6a39b}
.tint{opacity:.2}
.ink{stroke:#1f1e1d}
.inkf{fill:#1f1e1d}
.hollow{fill:#262624}
}`

type Tone = 'ok' | 'ask' | 'no' | 'fyi' | 'brand' | 'mute'
type Mark = 'check' | 'question' | 'cross' | 'bolt' | 'square' | 'triangle' | 'dot'

/** A whole number that is safe to print: never negative, never a fraction, never NaN. */
const int = (n: number): number => (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const r1 = (v: number) => Math.round(v * 10) / 10

function doc(h: number, parts: string[]): string {
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}" role="img">`,
    `<style>${STYLE}</style>`,
    `<rect class="panel" x="0.5" y="0.5" width="${W - 1}" height="${h - 1}" rx="14"/>`,
    ...parts,
    '</svg>',
  ].join('')
}

/** A filled disc with a white mark on it: the same marks the text rows use. */
function badge(cx: number, cy: number, tone: Tone, mark: Mark, r = 11): string {
  const at = `transform="translate(${cx} ${cy})"`
  const inner = {
    check: `<path class="ink" ${at} d="M-5 0l3.5 4l6.5-8"/>`,
    cross: `<path class="ink" ${at} d="M-4-4l8 8M4-4l-8 8"/>`,
    question: `<path class="ink" ${at} d="M-3.5-3a3.5 3.5 0 1 1 5 3.2c-1 .6-1.5 1.2-1.5 2.3"/><circle class="inkf" ${at} cx="0" cy="6" r="1.4"/>`,
    bolt: `<path class="inkf" ${at} d="M2-7L-5 1h4l-2 6l7-8.5h-4z"/>`,
    square: `<rect class="inkf" ${at} x="-4" y="-4" width="8" height="8"/>`,
    triangle: `<path class="inkf" ${at} d="M0-5L5 4H-5z"/>`,
    dot: `<circle class="inkf" ${at} cx="0" cy="0" r="3.5"/>`,
  }[mark]
  return `<circle class="${tone}" cx="${cx}" cy="${cy}" r="${r}"/>${inner}`
}

function arrowDown(x: number, y1: number, y2: number): string {
  return `<line class="line" x1="${x}" y1="${y1}" x2="${x}" y2="${y2 - 5}"/><path class="head" d="M${x - 4.5} ${y2 - 6}L${x + 4.5} ${y2 - 6}L${x} ${y2}Z"/>`
}

function arrowRight(x1: number, x2: number, y: number): string {
  return `<line class="line" x1="${x1}" y1="${y}" x2="${x2 - 5}" y2="${y}"/><path class="head" d="M${x2 - 6} ${y - 4.5}L${x2 - 6} ${y + 4.5}L${x2} ${y}Z"/>`
}

// --- Overview: the setup as four tiles ------------------------------------------

export type SetupPicture = { allow: number; ask: number; deny: number; scripts: number; toCheck: number }

export function setupSvg(p: SetupPicture): string {
  const tiles: [Tone, Mark, number, string, string][] = [
    ['ok', 'check', int(p.allow), 'run without', 'asking'],
    ['ask', 'question', int(p.ask), 'ask you', 'first'],
    ['no', 'cross', int(p.deny), 'blocked', 'outright'],
    ['brand', 'bolt', int(p.scripts), 'scripts', '(hooks)'],
  ]
  const tw = 73
  const gap = 8
  const parts: string[] = []
  tiles.forEach(([tone, mark, n, l1, l2], i) => {
    const x = 12 + i * (tw + gap)
    const cx = x + tw / 2
    parts.push(`<rect class="card" x="${x}" y="12" width="${tw}" height="96" rx="10"/>`)
    parts.push(`<rect class="${tone} tint" x="${x}" y="12" width="${tw}" height="96" rx="10"/>`)
    parts.push(badge(cx, 32, tone, mark))
    parts.push(`<text class="big" x="${cx}" y="68" text-anchor="middle">${n}</text>`)
    parts.push(`<text class="xs" x="${cx}" y="84" text-anchor="middle">${l1}</text>`)
    parts.push(`<text class="xs" x="${cx}" y="97" text-anchor="middle">${l2}</text>`)
  })
  const check = int(p.toCheck)
  const tone: Tone = check ? 'ask' : 'ok'
  parts.push(`<rect class="${tone} tint" x="12" y="118" width="${W - 24}" height="30" rx="10"/>`)
  parts.push(badge(30, 133, tone, check ? 'triangle' : 'check', 9))
  parts.push(`<text class="t" x="46" y="137">${check ? `${plural(check, 'thing')} to check` : 'Nothing risky found'}</text>`)
  return doc(160, parts)
}

export function setupAlt(p: SetupPicture): string {
  return `Your setup: ${plural(int(p.allow), 'rule')} run without asking, ${plural(int(p.ask), 'rule')} ask you first, ${plural(int(p.deny), 'rule')} blocked, ${plural(int(p.scripts), 'script')} on events (hooks). ${int(p.toCheck) ? `${plural(int(p.toCheck), 'thing')} to check.` : 'Nothing risky found.'}`
}

// --- Overview: how one action gets decided --------------------------------------

export type DecidePicture = { gates: number; deny: number; ask: number; allow: number }

export function decideSvg(p: DecidePicture): string {
  const rungs: [Tone, Mark, string, number | null, string, Tone][] = [
    ['brand', 'bolt', 'Scripts (hooks)', int(p.gates), 'can stop it', 'no'],
    ['no', 'cross', 'Blocked (deny)', int(p.deny), 'stops', 'no'],
    ['ask', 'question', 'Ask first (ask)', int(p.ask), 'asks you', 'ask'],
    ['ok', 'check', 'Allowed (allow)', int(p.allow), 'runs', 'ok'],
    ['mute', 'dot', 'Nothing matched', null, 'mode decides', 'mute'],
  ]
  const parts: string[] = []
  const rx = 12
  const rw = 196
  const rh = 36
  const step = 50
  const cx = rx + rw / 2
  parts.push(`<rect class="card" x="${cx - 88}" y="12" width="176" height="26" rx="13"/>`)
  parts.push(`<text class="t" x="${cx}" y="29" text-anchor="middle">Claude wants to use a tool</text>`)
  rungs.forEach(([tone, mark, title, n, out, outTone], i) => {
    const y = 54 + i * step
    const cy = y + rh / 2
    parts.push(arrowDown(cx, y - 16 + (i === 0 ? 0 : 2), y))
    parts.push(`<rect class="card" x="${rx}" y="${y}" width="${rw}" height="${rh}" rx="10"/>`)
    parts.push(badge(rx + 20, cy, tone, mark))
    parts.push(`<text class="t" x="${rx + 38}" y="${cy + 4}">${title}</text>`)
    if (n !== null) parts.push(`<text class="num" x="${rx + rw - 12}" y="${cy + 5}" text-anchor="end">${n}</text>`)
    // A match leaves the ladder to the right.
    const ox = rx + rw + 26
    const ow = W - 12 - ox
    parts.push(arrowRight(rx + rw + 3, ox - 2, cy))
    parts.push(`<rect class="${outTone} tint" x="${ox}" y="${cy - 13}" width="${ow}" height="26" rx="13"/>`)
    parts.push(`<text class="t ${outTone}-t" x="${ox + ow / 2}" y="${cy + 4}" text-anchor="middle">${out}</text>`)
  })
  const h = 54 + rungs.length * step - (step - rh) + 26
  parts.push(`<text class="xs" x="${W / 2}" y="${h - 10}" text-anchor="middle">Checked top to bottom. The first match wins.</text>`)
  return doc(h, parts)
}

export function decideAlt(p: DecidePicture): string {
  return `How one action is decided, top to bottom, first match wins: 1 scripts that run before a tool (${int(p.gates)}) can stop it; 2 the blocked list (${int(p.deny)}) stops it; 3 the ask-first list (${int(p.ask)}) asks you; 4 the allowed list (${int(p.allow)}) runs it; 5 if nothing matched, the mode decides.`
}

// --- Overview: which file wins ----------------------------------------------------

export type StackLayer = { state: 'on' | 'off' | 'broken'; isLocked: boolean; rules: number; scripts: number; settings: number }

/** Highest first, in the order Claude Code ranks them. */
const STACK_NAMES = ['Your organization', 'Launch flags', 'This project, just you', 'This project, shared', 'You, every project'] as const

function lock(x: number, y: number): string {
  return `<g transform="translate(${x} ${y})"><path class="line" style="stroke-width:1.5" d="M-3-1v-3a3 3 0 0 1 6 0v3"/><rect class="head" x="-4.5" y="-1" width="9" height="7" rx="1.5"/></g>`
}

function holds(l: StackLayer): string {
  if (l.state === 'off') return 'not in use'
  if (l.state === 'broken') return 'broken, skipped'
  const bits = [int(l.rules) ? plural(int(l.rules), 'rule') : '', int(l.scripts) ? plural(int(l.scripts), 'script') : '', int(l.settings) ? plural(int(l.settings), 'setting') : ''].filter(Boolean)
  return bits.join(' · ') || 'empty'
}

export function stackSvg(layers: readonly StackLayer[]): string {
  const parts: string[] = []
  const x = 44
  const w = W - x - 12
  const h = 38
  const step = 44
  STACK_NAMES.forEach((name, i) => {
    const l = layers[i] ?? { state: 'off', isLocked: false, rules: 0, scripts: 0, settings: 0 }
    const y = 14 + i * step
    const cls = l.state === 'off' ? 'off' : 'card'
    parts.push(`<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="9"/>`)
    if (l.state === 'broken') parts.push(`<rect class="no tint" x="${x}" y="${y}" width="${w}" height="${h}" rx="9"/>`)
    if (l.state === 'on') parts.push(`<rect class="brand" x="${x}" y="${y + 7}" width="4" height="${h - 14}" rx="2"/>`)
    parts.push(`<text class="${l.state === 'off' ? 's' : 't'}" x="${x + 14}" y="${y + 16}">${name}</text>`)
    if (l.isLocked) parts.push(lock(x + w - 16, y + 13))
    parts.push(`<text class="xs${l.state === 'broken' ? ' no-t' : ''}" x="${x + 14}" y="${y + 30}">${holds(l)}</text>`)
    parts.push(`<text class="${l.state === 'off' ? 's' : 'num'}" x="22" y="${y + h / 2 + 5}" text-anchor="middle">${i + 1}</text>`)
  })
  const bottom = 14 + STACK_NAMES.length * step
  parts.push(`<text class="xs" x="${W / 2}" y="${bottom + 10}" text-anchor="middle">For a one-value setting, the highest file that sets it wins.</text>`)
  return doc(bottom + 22, parts)
}

export function stackAlt(layers: readonly StackLayer[]): string {
  const rows = STACK_NAMES.map((name, i) => `${i + 1} ${name}${layers[i]?.isLocked ? ' (locked)' : ''}: ${holds(layers[i] ?? { state: 'off', isLocked: false, rules: 0, scripts: 0, settings: 0 })}`)
  return `Which file wins, highest first: ${rows.join('; ')}.`
}

// --- History: what happened to each tool call -------------------------------------

export type Decision = 'allow' | 'ask' | 'deny'
export type HistoryPicture = {
  /** Calls that went ahead without a question. A call you approved also ran, so this is not "ran". */
  unasked: number
  asked: number
  blocked: number
  recent: readonly Decision[]
  /** Set when the counts cover only the last so-many calls, not the whole session. */
  window?: number
}

const DECISION_TONE: Record<Decision, Tone> = { allow: 'ok', ask: 'ask', deny: 'no' }
/** The narrowest a share of the bar is drawn, in px. */
const BAR_MIN = 6
/** How many of the latest calls the strip shows. */
const STRIP_MAX = 40

/** The calls the strip shows, oldest first: the last 40 whose decision is one of the three. The drawing and its words both read this. */
const stripOf = (p: HistoryPicture): Decision[] => p.recent.filter(d => Object.hasOwn(DECISION_TONE, d)).slice(-STRIP_MAX)

/** One call on the strip: a disc was not asked, a diamond asked, a square was blocked. */
function pip(x: number, y: number, d: Decision): string {
  const tone = DECISION_TONE[d] ?? 'mute'
  if (d === 'ask') return `<path class="${tone}" d="M${x} ${y - 6}L${x + 6} ${y}L${x} ${y + 6}L${x - 6} ${y}Z"/>`
  if (d === 'deny') return `<rect class="${tone}" x="${x - 5}" y="${y - 5}" width="10" height="10" rx="1.5"/>`
  return `<circle class="${tone}" cx="${x}" cy="${y}" r="5"/>`
}

export function historySvg(p: HistoryPicture): string {
  const counts: [Decision, number, string][] = [['allow', int(p.unasked), 'not asked'], ['ask', int(p.asked), 'asked'], ['deny', int(p.blocked), 'blocked']]
  const total = counts.reduce((a, [, n]) => a + n, 0)
  const parts: string[] = []
  const bx = 12
  const bw = W - 24
  // The share of each outcome, as one bar.
  parts.push(`<rect class="track" x="${bx}" y="14" width="${bw}" height="14" rx="7"/>`)
  if (total > 0) {
    parts.push(`<clipPath id="bar"><rect x="${bx}" y="14" width="${bw}" height="14" rx="7"/></clipPath><g clip-path="url(#bar)">`)
    // Every outcome that happened keeps a sliver wide enough to see; the widest gives up the room.
    const shown = counts.filter(([, n]) => n > 0)
    const widths = shown.map(([, n]) => Math.max(BAR_MIN, (bw * n) / total))
    const over = widths.reduce((a, w) => a + w, 0) - bw
    if (over > 0) widths[widths.indexOf(Math.max(...widths))]! -= over
    let x = bx
    shown.forEach(([d], i) => {
      const w = r1(widths[i]!)
      parts.push(`<rect class="${DECISION_TONE[d]}" x="${r1(x)}" y="14" width="${w}" height="14"/>`)
      x += w
    })
    parts.push('</g>')
  }
  counts.forEach(([d, n, word], i) => {
    const x = bx + 8 + i * 108
    parts.push(pip(x, 46, d))
    parts.push(`<text class="num" x="${x + 12}" y="51">${n}</text>`)
    parts.push(`<text class="s" x="${x + 16 + String(n).length * 9}" y="50">${word}</text>`)
  })
  // The last calls in order: oldest first, read left to right and then down, like text.
  const recent = stripOf(p)
  const perRow = 20
  const rows = Math.max(1, Math.ceil(recent.length / perRow))
  const top = 72
  if (recent.length === 0) {
    parts.push(`<text class="s" x="${W / 2}" y="${top + 6}" text-anchor="middle">No tool calls yet this session</text>`)
  } else {
    recent.forEach((d, i) => parts.push(pip(bx + 8 + (i % perRow) * 16, top + Math.floor(i / perRow) * 18, d)))
    // One caption for the whole strip. A word under one end would sit under the wrong call once the strip wraps.
    parts.push(`<text class="xs" x="${bx}" y="${top + rows * 18 + 6}">oldest first, left to right</text>`)
    parts.push(`<text class="xs" x="${W - bx}" y="${top + rows * 18 + 6}" text-anchor="end">last ${plural(recent.length, 'call')}</text>`)
  }
  return doc(top + rows * 18 + (recent.length ? 18 : 10), parts)
}

const DECISION_WORD: Record<Decision, string> = { allow: 'not asked', ask: 'asked', deny: 'blocked' }

/** "This session", or "The last 150 tool calls" once older calls have dropped off the list. */
const scopeWords = (window: number | undefined): string => (window && int(window) > 0 ? `The last ${plural(int(window), 'tool call')}` : 'This session')

export function historyAlt(p: HistoryPicture): string {
  const recent = stripOf(p).map(d => DECISION_WORD[d])
  const order = recent.length ? ` The last ${plural(recent.length, 'call')}, oldest first: ${recent.join(', ')}.` : ''
  return `${scopeWords(p.window)}: ${plural(int(p.unasked), 'tool call')} ran without asking, ${int(p.asked)} asked you first, ${int(p.blocked)} blocked.${order}`
}

// --- To check: how many of each kind ----------------------------------------------

export type ChecksPicture = { high: number; warn: number; info: number }

export function checksSvg(p: ChecksPicture): string {
  const tiles: [Tone, Mark, number, string, string][] = [
    ['no', 'square', int(p.high), 'Risky', 'could cause harm'],
    ['ask', 'triangle', int(p.warn), 'Worth a look', 'likely a mistake'],
    ['fyi', 'dot', int(p.info), 'For your info', 'nothing to do'],
  ]
  const tw = 100
  const gap = 8
  const parts: string[] = []
  tiles.forEach(([tone, mark, n, title, sub], i) => {
    const x = 12 + i * (tw + gap)
    parts.push(`<rect class="card" x="${x}" y="12" width="${tw}" height="76" rx="10"/>`)
    if (n) parts.push(`<rect class="${tone} tint" x="${x}" y="12" width="${tw}" height="76" rx="10"/>`)
    parts.push(badge(x + 20, 34, n ? tone : 'mute', mark))
    parts.push(`<text class="big" x="${x + tw - 12}" y="42" text-anchor="end">${n}</text>`)
    parts.push(`<text class="t" x="${x + 10}" y="64">${title}</text>`)
    parts.push(`<text class="xs" x="${x + 10}" y="78">${sub}</text>`)
  })
  return doc(100, parts)
}

export function checksAlt(p: ChecksPicture): string {
  return `To check: ${int(p.high)} risky, ${int(p.warn)} worth a look, ${int(p.info)} for your information.`
}

// --- Presets: where each one moves the dial -----------------------------------------

/**
 * `partial`: switched on, but some or all of its rules are no longer in the settings file.
 * `unreadable`: switched on, but the settings file can't be read, so whether its rules are there is unknown.
 */
export type PresetState = 'on' | 'off' | 'partial' | 'unreadable'
/**
 * Fixed words under each pin. Careful and Away sit 66px apart and can both be partial, so the word is short.
 * It is true whether a few of the rules are gone or every one, so it never says how much of the preset is left.
 */
const PRESET_WORD: Record<PresetState, string> = { on: 'on', off: 'off', partial: 'rules gone', unreadable: "can't read" }
export type DialPicture = { careful: PresetState; away: PresetState; sprint: PresetState }

export function dialSvg(p: DialPicture): string {
  const parts: string[] = []
  const x1 = 28
  const x2 = W - 28
  const y = 74
  const mid = (x1 + x2) / 2
  parts.push(`<rect class="track" x="${x1}" y="${y - 4}" width="${x2 - x1}" height="8" rx="4"/>`)
  parts.push(`<rect class="ask tint" x="${x1}" y="${y - 4}" width="${mid - x1}" height="8" rx="4"/>`)
  parts.push(`<rect class="ok tint" x="${mid}" y="${y - 4}" width="${x2 - mid}" height="8" rx="4"/>`)
  parts.push(`<line class="line" x1="${mid}" y1="${y - 10}" x2="${mid}" y2="${y + 10}"/>`)
  parts.push(`<text class="xs" x="${mid}" y="${y + 24}" text-anchor="middle">as it is now</text>`)
  parts.push(`<path class="head" d="M${x1 - 12} ${y}l8-5v10z"/><path class="head" d="M${x2 + 12} ${y}l-8-5v10z"/>`)
  parts.push(`<text class="s" x="${x1 - 14}" y="${y + 24}">Claude asks more</text>`)
  parts.push(`<text class="s" x="${x2 + 14}" y="${y + 24}" text-anchor="end">asks less</text>`)
  const pins: [string, PresetState, number, Tone][] = [
    ['Careful', p.careful, x1 + 34, 'ask'],
    ['Away', p.away, x1 + 100, 'ask'],
    ['Sprint', p.sprint, x2 - 44, 'ok'],
  ]
  for (const [name, state, px, tone] of pins) {
    // Three looks, so a preset that lost rules, or whose file can't be read, never reads as fully on: a filled pin with
    // a tick (on), a hollow red pin with a bar (on, with rules gone or the file unreadable), a hollow grey pin (off).
    const isOn = state === 'on'
    const isPartial = state === 'partial' || state === 'unreadable'
    parts.push(`<line class="line ${isOn ? `${tone}-l` : isPartial ? 'no-l' : 'mute-l'}" x1="${px}" y1="${y - 26}" x2="${px}" y2="${y - 9}"/>`)
    if (isOn) parts.push(`<circle class="${tone}" cx="${px}" cy="${y}" r="9"/><path class="ink" transform="translate(${px} ${y})" d="M-4 0l3 3.2l5-6.2"/>`)
    else if (isPartial) parts.push(`<circle class="hollow no-l" cx="${px}" cy="${y}" r="8"/><rect class="no" x="${px - 1}" y="${y - 5}" width="2" height="6" rx="1"/><circle class="no" cx="${px}" cy="${y + 4}" r="1.2"/>`)
    else parts.push(`<circle class="hollow mute-l" cx="${px}" cy="${y}" r="8"/>`)
    parts.push(`<text class="t${isOn ? ` ${tone}-t` : isPartial ? ' no-t' : ''}" x="${px}" y="${y - 44}" text-anchor="middle">${name}</text>`)
    parts.push(`<text class="xs${isPartial ? ' no-t' : ''}" x="${px}" y="${y - 31}" text-anchor="middle">${PRESET_WORD[state]}</text>`)
  }
  return doc(112, parts)
}

export function dialAlt(p: DialPicture): string {
  const word = (s: PresetState): string => (s === 'on' ? 'on' : s === 'partial' ? 'on, with rules gone from the file' : s === 'unreadable' ? "on, but its settings file can't be read" : 'off')
  return `Presets on a scale from Claude asks more to asks less: Careful (${word(p.careful)}) and Away (${word(p.away)}) make Claude ask more; Sprint (${word(p.sprint)}) makes it ask less.`
}

// --- History: what kind of action each tool call was -------------------------------

/** One bar per act class that was used, in the ontology's own order. */
export function actsSvg(t: ActTally): string {
  const rows = ACT_CLASSES.map(c => [ACT_INFO[c].name, int(t[c])] as const).filter(([, n]) => n > 0)
  const max = rows.reduce((a, [, n]) => Math.max(a, n), 0)
  const parts: string[] = []
  const lx = 12
  const bx = 92
  const bw = W - bx - 44
  if (rows.length === 0) parts.push(`<text class="s" x="${W / 2}" y="30" text-anchor="middle">No actions yet this session</text>`)
  rows.forEach(([name, n], i) => {
    const y = 14 + i * 22
    parts.push(`<text class="t" x="${lx}" y="${y + 12}">${name}</text>`)
    parts.push(`<rect class="track" x="${bx}" y="${y + 2}" width="${bw}" height="12" rx="6"/>`)
    parts.push(`<rect class="brand" x="${bx}" y="${y + 2}" width="${Math.max(12, r1((bw * n) / max))}" height="12" rx="6"/>`)
    parts.push(`<text class="num" x="${W - 12}" y="${y + 13}" text-anchor="end">${n}</text>`)
  })
  return doc(Math.max(1, rows.length) * 22 + (rows.length ? 22 : 30), parts)
}

/** `window`: set when the tally covers only the last so-many calls. */
export function actsAlt(t: ActTally, window?: number): string {
  const rows = ACT_CLASSES.filter(c => int(t[c]) > 0).map(c => `${ACT_INFO[c].name} ${int(t[c])}`)
  const scope = window && int(window) > 0 ? `in the last ${plural(int(window), 'tool call')}` : 'this session'
  return rows.length ? `Actions that ran ${scope}, by class: ${rows.join(', ')}.` : 'No actions yet this session.'
}
