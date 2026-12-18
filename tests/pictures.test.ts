import { describe, expect, test } from 'claude-code/testing'

import { loopAlt } from '../hooks/loopsvg'
import type { LoopPicture } from '../hooks/loopsvg'
import { dialAlt, dialSvg, historyAlt, historySvg } from '../hooks/pictures'

type Decision = 'allow' | 'ask' | 'deny'
const calls = (n: number, d: Decision = 'allow'): Decision[] => Array.from({ length: n }, () => d)
/** The width of the share bar's segment in one tone. */
const barWidth = (svg: string, tone: string): number => Number(new RegExp(`<rect class="${tone}" x="[\\d.]+" y="14" width="([\\d.]+)"`).exec(svg)?.[1] ?? 0)

describe('the history picture', () => {
  test('the strip is read like text, and its caption never sits under the wrong call', () => {
    // 21 calls wrap onto a second row. A word under one end of the last row would name the wrong call.
    for (const n of [3, 20, 21, 40]) {
      const svg = historySvg({ ran: n, asked: 0, blocked: 0, recent: calls(n) })
      expect(svg).toContain('>oldest first, left to right<')
      expect(svg).toContain(`>last ${n} call${n === 1 ? '' : 's'}<`)
      expect(svg).not.toContain('>oldest<')
      expect(svg).not.toContain('>newest<')
    }
    // Only the last 40 are drawn, and the caption says 40.
    expect(historySvg({ ran: 45, asked: 0, blocked: 0, recent: calls(45) })).toContain('>last 40 calls<')
  })

  test('one blocked call among many is still wide enough to see', () => {
    const svg = historySvg({ ran: 149, asked: 0, blocked: 1, recent: [...calls(149), 'deny'] })
    const ran = barWidth(svg, 'ok')
    const blocked = barWidth(svg, 'no')
    expect(blocked).toBeGreaterThanOrEqual(6)
    // The widest share gives up the room, so the bar is as long as it was.
    const even = historySvg({ ran: 1, asked: 0, blocked: 1, recent: ['allow', 'deny'] })
    expect(Math.round(ran + blocked)).toBe(Math.round(barWidth(even, 'ok') + barWidth(even, 'no')))
    // A share that did not happen is not drawn at all.
    expect(barWidth(svg, 'ask')).toBe(0)
  })

  test('the words carry the order the strip draws, and say when they cover only the last calls', () => {
    expect(historyAlt({ ran: 1, asked: 1, blocked: 1, recent: ['allow', 'deny', 'ask'] })).toBe('This session: 1 tool call ran, 1 asked you first, 1 blocked. The last 3 calls, oldest first: ran, blocked, asked.')
    expect(historyAlt({ ran: 0, asked: 0, blocked: 0, recent: [] })).toBe('This session: 0 tool calls ran, 0 asked you first, 0 blocked.')
    expect(historyAlt({ ran: 150, asked: 0, blocked: 0, recent: calls(150), window: 150 })).toMatch(/^The last 150 tool calls: 150 tool calls ran, 0 asked you first, 0 blocked\. The last 40 calls, oldest first: ran, ran, /)
  })
})

describe('the presets dial', () => {
  test('a preset that lost rules is drawn as neither on nor off', () => {
    const svg = dialSvg({ careful: 'on', away: 'partial', sprint: 'off' })
    expect(svg).toContain('>rules missing<')
    expect(svg).toContain('>on<')
    expect(svg).toContain('>off<')
    // Its pin is hollow, like off, in the warning colour: only a preset that is whole gets the filled pin with a tick.
    expect((svg.match(/<path class="ink"/g) ?? []).length).toBe(1)
    expect(svg).toContain('class="hollow no-l"')
    expect(dialSvg({ careful: 'on', away: 'on', sprint: 'off' })).not.toContain('rules missing')
    expect(dialAlt({ careful: 'on', away: 'partial', sprint: 'off' })).toBe('Presets on a scale from Claude asks more to asks less: Careful (on) and Away (on, but some of its rules are missing) make Claude ask more; Sprint (off) makes it ask less.')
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
})
