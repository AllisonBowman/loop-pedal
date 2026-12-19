// The loop, drawn: a picture of the beats for the surfaces that draw an Svg
// (the Desktop app, VS Code, the phones). The terminal keeps the text diagram.
//
// Only fixed words and whole numbers go into the markup. Commands, tool names,
// file names and loop names never do, so nothing a hook or a settings file
// says can change the drawing or reach inside it.

import { ACT_INFO, STEP_CLASS, STEP_INFO } from './ontology'
import type { ActClass } from './ontology'

export type PictureBeat = 'start' | 'prompt' | 'before' | 'tool' | 'after' | 'finish'

export type LoopPicture = {
  /** The beat Claude is on now, or null when it is waiting for you. */
  now: PictureBeat | null
  /** Pedals (hooks) set on each beat. */
  counts: Partial<Record<PictureBeat, number>>
  /** Beats holding a pedal from a loop that is playing. */
  looped: Partial<Record<PictureBeat, boolean>>
  /** Tools Claude has used so far this turn. */
  laps: number
  /** The class of the tool Claude last used, if any: named on the Act step. */
  act?: ActClass | null
}

const W = 340
const CX = 170
const R = 90 // the ring
const HUB = 34 // the circle in the middle of the ring
const NODE_W = 100
const NODE_H = 40
const PILL_W = 250

const STYLE = `
.panel{fill:#faf9f5;stroke:#e8e6dc}
.node{fill:#ffffff;stroke:#d9d6cc}
.ring{fill:none;stroke:#b0aea5;stroke-width:2}
.head{fill:#b0aea5}
.hub{fill:#f0eee6}
.t{fill:#141413;font:600 12px system-ui,-apple-system,'Segoe UI',sans-serif}
.s{fill:#6b6961;font:400 11px system-ui,-apple-system,'Segoe UI',sans-serif}
.big{fill:#141413;font:700 20px system-ui,-apple-system,'Segoe UI',sans-serif}
.now .node{fill:#d97757;stroke:#c6613f}
.now .t,.now .s{fill:#1f1e1d}
.glow{fill:none;stroke:#d97757;stroke-width:5;opacity:.35}
.dot{fill:#d97757}
.chip{fill:#f0eee6;stroke:#d9d6cc}
.c{fill:#6b6961;font:600 9px system-ui,-apple-system,'Segoe UI',sans-serif;letter-spacing:.3px}
.now .chip{fill:#1f1e1d;stroke:#1f1e1d}
.now .c{fill:#faf9f5}
.now .dot{fill:#1f1e1d}
@media (prefers-color-scheme: dark){
.panel{fill:#262624;stroke:#3d3d3a}
.node{fill:#30302e;stroke:#4a4945}
.ring{stroke:#6b6961}
.head{fill:#6b6961}
.hub{fill:#1f1e1d}
.t,.big{fill:#faf9f5}
.s{fill:#a6a39b}
.chip{fill:#3d3d3a;stroke:#4a4945}
.c{fill:#c2c0b6}
}`

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** A count as the drawing and its words both read it: a whole number, never below zero. */
const whole = (n: number | undefined): number => Math.max(0, Math.floor(Number.isFinite(n) ? (n as number) : 0))

function countLine(p: LoopPicture, beat: PictureBeat): string {
  const n = whole(p.counts[beat])
  return n ? plural(n, 'pedal') : 'no pedals'
}

/** A rounded box with a title line and a small line under it. */
function box(p: LoopPicture, beat: PictureBeat, cx: number, cy: number, w: number, title: string, sub: string): string {
  const x = cx - w / 2
  const y = cy - NODE_H / 2
  const isNow = p.now === beat
  const dot = p.looped[beat] ? `<circle class="dot" cx="${x + 12}" cy="${cy + 9}" r="3.5"/>` : ''
  return [
    `<g class="${isNow ? 'now' : 'beat'}">`,
    isNow ? `<rect class="glow" x="${x - 3}" y="${y - 3}" width="${w + 6}" height="${NODE_H + 6}" rx="13"/>` : '',
    `<rect class="node" x="${x}" y="${y}" width="${w}" height="${NODE_H}" rx="10"/>`,
    `<text class="t" x="${cx}" y="${cy - 3}" text-anchor="middle">${title}</text>`,
    `<text class="s" x="${cx}" y="${cy + 13}" text-anchor="middle">${sub}</text>`,
    dot,
    chip(beat, x + 8, y),
    '</g>',
  ].join('')
}

/** The step's class, as a small tag sitting on the box's top edge. */
function chip(beat: PictureBeat, x: number, y: number): string {
  const name = STEP_INFO[STEP_CLASS[beat]].name.toUpperCase()
  const w = name.length * 6 + 10
  return `<rect class="chip" x="${x}" y="${y - 7}" width="${w}" height="14" rx="7"/><text class="c" x="${x + w / 2}" y="${y + 3.5}" text-anchor="middle">${name}</text>`
}

/** A straight arrow pointing down, from y1 to y2 at x. */
function down(x: number, y1: number, y2: number): string {
  return `<line class="ring" x1="${x}" y1="${y1}" x2="${x}" y2="${y2 - 6}"/><path class="head" d="M${x - 5} ${y2 - 7}L${x + 5} ${y2 - 7}L${x} ${y2}Z"/>`
}

/** An arrowhead on the ring at angle `deg`, pointing clockwise. */
function ringHead(cy: number, deg: number): string {
  const a = (deg * Math.PI) / 180
  const px = CX + R * Math.cos(a)
  const py = cy + R * Math.sin(a)
  const tx = -Math.sin(a) // clockwise tangent, with y pointing down
  const ty = Math.cos(a)
  const nx = -ty
  const ny = tx
  const f = (v: number) => v.toFixed(1)
  const tip = `${f(px + tx * 6)} ${f(py + ty * 6)}`
  const l = `${f(px - tx * 5 + nx * 5)} ${f(py - ty * 5 + ny * 5)}`
  const r = `${f(px - tx * 5 - nx * 5)} ${f(py - ty * 5 - ny * 5)}`
  return `<path class="head" d="M${tip}L${l}L${r}Z"/>`
}

/** The SVG document for the loop, sized 340 wide; it scales to the space it is given. */
export function loopSvg(p: LoopPicture): string {
  const laps = whole(p.laps)
  const parts: string[] = []
  let y = 14
  const showStart = whole(p.counts.start) > 0
  if (showStart) {
    parts.push(box(p, 'start', CX, y + NODE_H / 2, PILL_W, '0 When a session starts', countLine(p, 'start')))
    parts.push(down(CX, y + NODE_H, y + NODE_H + 18))
    y += NODE_H + 18
  }
  const p1 = y
  const cy = p1 + NODE_H + 22 + NODE_H / 2 + R
  const deg = (d: number) => (d * Math.PI) / 180
  const round = (v: number) => Math.round(v * 10) / 10
  const n3 = { x: round(CX + R * Math.cos(deg(30))), y: round(cy + R * Math.sin(deg(30))) }
  const n4 = { x: round(CX + R * Math.cos(deg(150))), y: round(cy + R * Math.sin(deg(150))) }
  const p5 = cy + R + 30

  parts.push(box(p, 'prompt', CX, p1 + NODE_H / 2, PILL_W, '1 You send a message', countLine(p, 'prompt')))
  parts.push(down(CX, p1 + NODE_H, cy - R - NODE_H / 2))
  // The ring, then what sits on it.
  parts.push(`<circle class="ring" cx="${CX}" cy="${cy}" r="${R}"/>`)
  parts.push(ringHead(cy, 330), ringHead(cy, 90), ringHead(cy, 210))
  parts.push(`<circle class="hub" cx="${CX}" cy="${cy}" r="${HUB}"/>`)
  if (laps > 0) {
    parts.push(`<text class="big" x="${CX}" y="${cy + 1}" text-anchor="middle">${laps}</text>`)
    parts.push(`<text class="s" x="${CX}" y="${cy + 16}" text-anchor="middle">${laps === 1 ? 'tool so far' : 'tools so far'}</text>`)
  } else {
    parts.push(`<text class="s" x="${CX}" y="${cy - 4}" text-anchor="middle">repeats for</text>`)
    parts.push(`<text class="s" x="${CX}" y="${cy + 10}" text-anchor="middle">each tool</text>`)
  }
  parts.push(box(p, 'before', CX, cy - R, NODE_W, '2 Before tool', countLine(p, 'before')))
  parts.push(box(p, 'tool', n3.x, n3.y, NODE_W, '3 Tool runs', p.act && Object.hasOwn(ACT_INFO, p.act) ? `last: ${ACT_INFO[p.act].name}` : 'the tool itself'))
  parts.push(box(p, 'after', n4.x, n4.y, NODE_W, '4 After tool', countLine(p, 'after')))
  // Out of the ring once Claude needs no more tools.
  parts.push(down(n4.x, n4.y + NODE_H / 2, p5))
  parts.push(`<text class="s" x="${(n4.x - 7).toFixed(1)}" y="${(n4.y + NODE_H / 2 + p5) / 2 - 2}" text-anchor="end">no more</text>`)
  parts.push(`<text class="s" x="${(n4.x - 7).toFixed(1)}" y="${(n4.y + NODE_H / 2 + p5) / 2 + 11}" text-anchor="end">tools</text>`)
  parts.push(box(p, 'finish', CX, p5 + NODE_H / 2, PILL_W, '5 Claude finishes', countLine(p, 'finish')))

  const h = Math.round(p5 + NODE_H + 14)
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}" role="img">`,
    `<style>${STYLE}</style>`,
    `<rect class="panel" x="0.5" y="0.5" width="${W - 1}" height="${h - 1}" rx="14"/>`,
    ...parts,
    '</svg>',
  ].join('')
}

/** What the picture says, for a reader that cannot see it. */
export function loopAlt(p: LoopPicture, liveLine: string): string {
  // The same facts the drawing shows: every box, its pedal count, its class, and the marks on it.
  // The live line carries the tool count the hub shows.
  const on = (b: PictureBeat) => `${plural(whole(p.counts[b]), 'pedal')}${p.looped[b] ? ', from a playing loop' : ''}`
  const hasStart = whole(p.counts.start) > 0
  const last = p.act && Object.hasOwn(ACT_INFO, p.act) ? `, last action: ${ACT_INFO[p.act].name}` : ''
  return [
    `The loop: ${hasStart ? `0 when a session starts (${on('start')}); then ` : ''}1 you send a message (${on('prompt')}); then for each tool, 2 before the tool (${on('before')}), 3 the tool runs${last}, 4 after the tool (${on('after')}); then 5 Claude finishes (${on('finish')}).`,
    `Step classes: ${hasStart ? '0 Prepare, ' : ''}1 Receive, 2 Gate, 3 Act, 4 Check, 5 Hand back.`,
    liveLine,
  ].filter(Boolean).join(' ')
}
