import { describe, expect, test } from 'claude-code/testing'

import { loopAlt, loopSvg } from '../hooks/loopsvg'
import type { LoopPicture } from '../hooks/loopsvg'
import { dialAlt, dialSvg, historyAlt, historySvg } from '../hooks/pictures'

type Decision = 'allow' | 'ask' | 'deny'
const calls = (n: number, d: Decision = 'allow'): Decision[] => Array.from({ length: n }, () => d)
/** The width of the share bar's segment in one tone. */
const barWidth = (svg: string, tone: string): number => Number(new RegExp(`<rect class="${tone}" x="[\\d.]+" y="14" width="([\\d.]+)"`).exec(svg)?.[1] ?? 0)
/** The pips of the strip (not the three in the legend above it), in reading order: left to right, then down. */
const pips = (svg: string): { x: number; y: number; d: Decision }[] => {
  const out: { x: number; y: number; d: Decision }[] = []
  for (const m of svg.matchAll(/<circle class="ok" cx="([\d.]+)" cy="([\d.]+)" r="5"\/>/g)) out.push({ x: Number(m[1]), y: Number(m[2]), d: 'allow' })
  for (const m of svg.matchAll(/<path class="ask" d="M([\d.]+) ([\d.]+)L/g)) out.push({ x: Number(m[1]), y: Number(m[2]) + 6, d: 'ask' })
  for (const m of svg.matchAll(/<rect class="no" x="([\d.]+)" y="([\d.]+)" width="10" height="10" rx="1.5"\/>/g)) out.push({ x: Number(m[1]) + 5, y: Number(m[2]) + 5, d: 'deny' })
  return out.filter(p => p.y >= 72).sort((a, b) => a.y - b.y || a.x - b.x)
}
const WORD: Record<Decision, string> = { allow: 'not asked', ask: 'asked', deny: 'blocked' }

describe('the history picture', () => {
  test('the strip is read like text, and its caption never sits under the wrong call', () => {
    // 21 calls wrap onto a second row. A word under one end of the last row would name the wrong call.
    for (const n of [3, 20, 21, 40]) {
      const svg = historySvg({ unasked: n, asked: 0, blocked: 0, recent: calls(n) })
      expect(svg).toContain('>oldest first, left to right<')
      expect(svg).toContain(`>last ${n} call${n === 1 ? '' : 's'}<`)
      expect(svg).not.toContain('>oldest<')
      expect(svg).not.toContain('>newest<')
      expect(pips(svg).length).toBe(n)
    }
    // Only the last 40 are drawn, and the caption says 40.
    expect(historySvg({ unasked: 45, asked: 0, blocked: 0, recent: calls(45) })).toContain('>last 40 calls<')
  })

  test('the strip draws the last 40 calls, oldest at the top left, and the words list the same calls in the same order', () => {
    // 45 calls. The first five drop off. The 40 that are drawn read differently backwards: ask, block, block ... block, ask.
    const seq: Decision[] = ['deny', 'ask', 'allow', 'allow', 'deny', 'ask', 'deny', 'deny', ...calls(35), 'deny', 'ask']
    const pic = { unasked: 37, asked: 3, blocked: 5, recent: seq }
    const svg = historySvg(pic)
    const drawn = pips(svg)
    expect(drawn.map(p => p.d)).toEqual(seq.slice(-40))
    expect(drawn[0]).toEqual({ x: 20, y: 72, d: 'ask' })
    expect(drawn[1]).toEqual({ x: 36, y: 72, d: 'deny' })
    expect(drawn[2]).toEqual({ x: 52, y: 72, d: 'deny' })
    expect(drawn[3]).toEqual({ x: 68, y: 72, d: 'allow' })
    expect(drawn[20]).toEqual({ x: 20, y: 90, d: 'allow' })
    expect(drawn[38]).toEqual({ x: 308, y: 90, d: 'deny' })
    expect(drawn[39]).toEqual({ x: 324, y: 90, d: 'ask' })
    // The caption sits under the last row, clear of the pips.
    const captionY = Number(/<text class="xs" x="12" y="([\d.]+)">oldest first, left to right</.exec(svg)?.[1])
    expect(captionY).toBeGreaterThan(90 + 6)
    expect(/<text class="xs" x="328" y="([\d.]+)" text-anchor="end">last 40 calls</.exec(svg)?.[1]).toBe(String(captionY))
    // The words name the same calls in the same order.
    expect(historyAlt(pic)).toBe(`This session: 37 tool calls ran without asking, 3 asked you first, 5 blocked. The last 40 calls, oldest first: ${drawn.map(p => WORD[p.d]).join(', ')}.`)
  })

  test('a decision that is none of the three is left out of the drawing and of the words alike', () => {
    const pic = { unasked: 1, asked: 0, blocked: 1, recent: ['allow', 'bogus', 'deny', 'toString'] as unknown as Decision[] }
    const svg = historySvg(pic)
    expect(pips(svg).map(p => p.d)).toEqual(['allow', 'deny'])
    expect(svg).toContain('>last 2 calls<')
    expect(svg).not.toContain('native code')
    expect(historyAlt(pic)).toBe('This session: 1 tool call ran without asking, 0 asked you first, 1 blocked. The last 2 calls, oldest first: not asked, blocked.')
  })

  test('one call of a kind among many is still wide enough to see, whichever kind it is', () => {
    const svg = historySvg({ unasked: 149, asked: 0, blocked: 1, recent: [...calls(149), 'deny'] })
    const ran = barWidth(svg, 'ok')
    const blocked = barWidth(svg, 'no')
    expect(blocked).toBeGreaterThanOrEqual(6)
    // The widest share gives up the room, so the bar is as long as it was.
    const even = historySvg({ unasked: 1, asked: 0, blocked: 1, recent: ['allow', 'deny'] })
    expect(Math.round(ran + blocked)).toBe(Math.round(barWidth(even, 'ok') + barWidth(even, 'no')))
    // A share that did not happen is not drawn at all.
    expect(barWidth(svg, 'ask')).toBe(0)
    // The other way round: the widest share is not the first one.
    const mirror = historySvg({ unasked: 1, asked: 0, blocked: 149, recent: ['allow', ...calls(149, 'deny')] })
    expect(barWidth(mirror, 'ok')).toBeGreaterThanOrEqual(6)
    expect(Math.round(barWidth(mirror, 'ok') + barWidth(mirror, 'no'))).toBe(316)
    // Two small shares beside one large one.
    const three = historySvg({ unasked: 1, asked: 1, blocked: 148, recent: ['allow', 'ask', ...calls(148, 'deny')] })
    expect(barWidth(three, 'ok')).toBeGreaterThanOrEqual(6)
    expect(barWidth(three, 'ask')).toBeGreaterThanOrEqual(6)
    expect(Math.round(barWidth(three, 'ok') + barWidth(three, 'ask') + barWidth(three, 'no'))).toBe(316)
  })

  test('the counts are of how each call was decided, and say when they cover only the last calls', () => {
    // A call you were asked about and approved also ran, so the first count is "ran without asking", not "ran".
    expect(historyAlt({ unasked: 1, asked: 1, blocked: 1, recent: ['allow', 'deny', 'ask'] })).toBe('This session: 1 tool call ran without asking, 1 asked you first, 1 blocked. The last 3 calls, oldest first: not asked, blocked, asked.')
    expect(historyAlt({ unasked: 0, asked: 0, blocked: 0, recent: [] })).toBe('This session: 0 tool calls ran without asking, 0 asked you first, 0 blocked.')
    expect(historyAlt({ unasked: 150, asked: 0, blocked: 0, recent: calls(150), window: 150 })).toMatch(/^The last 150 tool calls: 150 tool calls ran without asking, 0 asked you first, 0 blocked\. The last 40 calls, oldest first: not asked, not asked, /)
    const svg = historySvg({ unasked: 150, asked: 0, blocked: 0, recent: calls(150) })
    expect(svg).toContain('>not asked<')
    expect(svg).not.toContain('>ran<')
    // Of 150 calls with one old block, the alt lists the newest 40: the block is counted, and is not among the calls listed.
    const old = historyAlt({ unasked: 149, asked: 0, blocked: 1, recent: ['deny', ...calls(149)] })
    expect(old).toContain(', 1 blocked. The last 40 calls, oldest first: not asked, ')
    expect(old.split('oldest first: ')[1]).not.toContain('blocked')
    // A block among the newest 40 is listed, in its place.
    expect(historyAlt({ unasked: 149, asked: 0, blocked: 1, recent: [...calls(148), 'deny', 'allow'] }).split('oldest first: ')[1]).toMatch(/not asked, blocked, not asked\.$/)
  })
})

describe('the presets dial', () => {
  const PIN_X = { careful: 62, away: 128, sprint: 268 } as const
  const label = (x: number, word: string) => `x="${x}" y="43" text-anchor="middle">${word}</text>`

  test('a preset that lost rules is drawn as neither on nor off, whichever preset it is', () => {
    for (const id of ['careful', 'away', 'sprint'] as const) {
      const svg = dialSvg({ careful: 'on', away: 'on', sprint: 'on', [id]: 'partial' })
      const x = PIN_X[id]
      expect(svg).toContain(`<text class="xs no-t" ${label(x, 'rules gone')}`)
      // Its pin is hollow, in the warning colour, with a bar and a dot inside: only a preset that is whole gets the filled pin with a tick.
      expect(svg).not.toContain(`<path class="ink" transform="translate(${x} 74)"`)
      expect(svg).toContain(`<circle class="hollow no-l" cx="${x}" cy="74" r="8"/><rect class="no" x="${x - 1}" y="69" width="2" height="6" rx="1"/><circle class="no" cx="${x}" cy="78" r="1.2"/>`)
      expect((svg.match(/<path class="ink"/g) ?? []).length).toBe(2)
    }
    const svg = dialSvg({ careful: 'on', away: 'partial', sprint: 'off' })
    expect(svg).toContain(`<text class="xs" ${label(62, 'on')}`)
    expect(svg).toContain(`<text class="xs" ${label(268, 'off')}`)
    expect(dialSvg({ careful: 'on', away: 'on', sprint: 'off' })).not.toContain('rules gone')
    // The words hold whether a few rules are gone or all of them: nothing says how much of the preset is left.
    expect(svg).not.toMatch(/partly|some/)
    expect(dialAlt({ careful: 'on', away: 'partial', sprint: 'off' })).toBe('Presets on a scale from Claude asks more to asks less: Careful (on) and Away (on, with rules gone from the file) make Claude ask more; Sprint (off) makes it ask less.')
  })

  test('a preset whose settings file cannot be read is drawn hollow, with its own words, not "rules gone"', () => {
    const svg = dialSvg({ careful: 'unreadable', away: 'unreadable', sprint: 'off' })
    expect(svg).toContain(`<text class="xs no-t" ${label(62, "can't read")}`)
    expect(svg).toContain(`<text class="xs no-t" ${label(128, "can't read")}`)
    expect(svg).not.toContain('rules gone')
    expect((svg.match(/<path class="ink"/g) ?? []).length).toBe(0)
    expect(svg).toContain(`<circle class="hollow no-l" cx="62" cy="74" r="8"/>`)
    expect("can't read".length).toBeLessThanOrEqual(11)
    expect(dialAlt({ careful: 'unreadable', away: 'off', sprint: 'off' })).toBe("Presets on a scale from Claude asks more to asks less: Careful (on, but its settings file can't be read) and Away (off) make Claude ask more; Sprint (off) makes it ask less.")
  })

  test('Careful and Away can both have lost rules, and each says so under its own pin', () => {
    // Every Careful rule is also an Away rule, so removing one leaves both in this state.
    const svg = dialSvg({ careful: 'partial', away: 'partial', sprint: 'off' })
    expect(svg).toContain(`<text class="xs no-t" ${label(62, 'rules gone')}`)
    expect(svg).toContain(`<text class="xs no-t" ${label(128, 'rules gone')}`)
    expect((svg.match(/<path class="ink"/g) ?? []).length).toBe(0)
    // The two words sit 66px apart. At 10px type eleven letters stay under that, so the word drawn must be that short.
    const drawn = [...svg.matchAll(/<text class="xs no-t"[^>]*>([^<]*)<\/text>/g)].map(m => m[1] ?? '')
    expect(drawn).toEqual(['rules gone', 'rules gone'])
    for (const word of drawn) expect(word.length).toBeLessThanOrEqual(11)
  })
})

describe('the loop, in words', () => {
  const base: LoopPicture = { now: null, counts: { start: 0, prompt: 1, before: 2, after: 0, finish: 1 }, looped: {}, laps: 0, act: null }

  test('says what the drawing shows: every count, the loop marks, the last action', () => {
    expect(loopAlt(base, 'Waiting for your next message.')).toBe(
      'The loop: 1 you send a message (1 pedal); then for each tool, 2 before the tool (2 pedals), 3 the tool runs, 4 after the tool (0 pedals); then 5 Claude finishes (1 pedal). Step classes: 1 Receive, 2 Gate, 3 Act, 4 Check, 5 Hand back. Waiting for your next message.',
    )
    const full = loopAlt({ ...base, counts: { ...base.counts, start: 1 }, looped: { finish: true }, act: 'run' }, 'Waiting for your next message.')
    // Step 0 is drawn only when a script sits on it, and the words follow.
    expect(full).toMatch(/^The loop: 0 when a session starts \(1 pedal\); then 1 you send a message/)
    expect(full).toContain('3 the tool runs, last action: Run,')
    expect(full).toContain('5 Claude finishes (1 pedal, from a playing loop)')
    expect(full).toContain('Step classes: 0 Prepare, 1 Receive,')
  })

  test('a pedal from a playing loop is said on whichever step holds it', () => {
    const alt = loopAlt({ ...base, counts: { start: 1, prompt: 1, before: 1, after: 1, finish: 1 }, looped: { start: true, prompt: true, before: true, after: true } }, '')
    expect(alt).toContain('0 when a session starts (1 pedal, from a playing loop)')
    expect(alt).toContain('1 you send a message (1 pedal, from a playing loop)')
    expect(alt).toContain('2 before the tool (1 pedal, from a playing loop)')
    expect(alt).toContain('4 after the tool (1 pedal, from a playing loop)')
    expect(alt).toContain('5 Claude finishes (1 pedal).')
  })

  test('the mark for a playing loop is drawn inside the box of the step that holds its pedal, and nowhere else', () => {
    const full = { ...base, counts: { start: 1, prompt: 1, before: 1, after: 1, finish: 1 } }
    const TITLE = { start: '0 When a session starts', prompt: '1 You send a message', before: '2 Before tool', after: '4 After tool', finish: '5 Claude finishes' } as const
    expect(loopSvg(full)).not.toContain('class="dot"')
    for (const beat of ['start', 'prompt', 'before', 'after', 'finish'] as const) {
      const svg = loopSvg({ ...full, looped: { [beat]: true } })
      const dots = [...svg.matchAll(/<circle class="dot" cx="([\d.]+)" cy="([\d.]+)"/g)]
      expect(dots.length).toBe(1)
      // The title sits 3 above the middle of its box and the mark 9 below it, at the box's left edge.
      const title = svg.match(new RegExp(`x="([\\d.]+)" y="([\\d.]+)"[^>]*>${TITLE[beat]}<`))
      expect(title).not.toBeNull()
      expect(Math.round((Number(dots[0]![2]) - Number(title![2])) * 100)).toBe(1200)
      expect(Number(dots[0]![1])).toBeLessThan(Number(title![1]))
      // No other step's title is on that line of the drawing.
      for (const other of Object.keys(TITLE) as (keyof typeof TITLE)[]) {
        if (other === beat) continue
        const t = svg.match(new RegExp(`x="([\\d.]+)" y="([\\d.]+)"[^>]*>${TITLE[other]}<`))
        if (t) expect(Math.abs(Number(dots[0]![2]) - Number(t[2]) - 12) < 1 && Math.abs(Number(t[1]) - Number(title![1])) < 1).toBe(false)
      }
    }
    // Two steps held by loops get two marks.
    expect(loopSvg({ ...full, looped: { before: true, finish: true } }).split('class="dot"').length - 1).toBe(2)
  })

  test('counts are whole numbers and an unknown action is not named, in the drawing and in the words alike', () => {
    const odd = { ...base, counts: { start: 0.5, prompt: -1, before: Number.NaN, after: 2.7, finish: 1 } }
    const alt = loopAlt(odd, '')
    expect(alt).toMatch(/^The loop: 1 you send a message \(0 pedals\); then for each tool, 2 before the tool \(0 pedals\), 3 the tool runs, 4 after the tool \(2 pedals\)/)
    // Half a script is no script: step 0 is neither drawn nor said.
    expect(loopSvg(odd)).not.toContain('0 When a session starts')
    // The drawing's own count lines are whole numbers too: 2.7 is drawn as 2, and nothing below none.
    const drawn = [...loopSvg(odd).matchAll(/>((?:no|\S+) pedals?)</g)].map(m => m[1])
    expect(drawn).toEqual(['no pedals', 'no pedals', '2 pedals', '1 pedal'])
    expect(loopSvg(odd)).not.toMatch(/2\.7|-1|NaN/)
    // The count of tools so far is whole as well, in the drawing and in the words.
    for (const laps of [2.9, -3, Number.NaN]) {
      const pic = { ...base, laps }
      expect(loopSvg(pic)).not.toMatch(/2\.9|-3|NaN/)
      expect(loopAlt(pic, '')).not.toMatch(/2\.9|-3|NaN/)
    }
    for (const act of ['toString', 'bogus', 'constructor']) {
      const pic = { ...base, act: act as unknown as LoopPicture['act'] }
      expect(loopAlt(pic, '')).not.toContain('last action')
      expect(loopSvg(pic)).not.toContain('last:')
      expect(loopSvg(pic)).toContain('the tool itself')
    }
    // Step 0 and the last action appear in the drawing exactly when the words say them.
    for (const pic of [base, { ...base, counts: { ...base.counts, start: 2 } }, { ...base, act: 'look' as const }, { ...base, counts: { ...base.counts, start: 1 }, act: 'change' as const }]) {
      const svg = loopSvg(pic)
      const words = loopAlt(pic, '')
      expect(svg.includes('0 When a session starts')).toBe(words.includes('0 when a session starts'))
      expect(svg.includes('last: ')).toBe(words.includes('last action: '))
    }
  })
})
