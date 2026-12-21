import { describe, expect, test } from 'claude-code/testing'
import { CARDS, SOUNDS, askLine, checkLive, nextSound } from '../hooks/changes'
import { PROFILES } from '../hooks/engine'
import { PEDAL_BEAT, PEDAL_TIMEOUT } from '../hooks/loop'

describe('the catalogue of changes', () => {
  test('every card says what it does, what it writes, its effect, its risk and how to undo it', () => {
    for (const c of CARDS) {
      for (const field of [c.title, c.what, c.writes, c.effect, c.risk, c.undo]) expect(field.trim().length).toBeGreaterThan(5)
      // A live change switches a setting of Loop Pedal's own; a built one names the tab where it is made.
      if (c.kind === 'live') expect(c.live).toBeDefined()
      else expect(c.goTo).toBeDefined()
    }
    expect(new Set(CARDS.map(c => c.id)).size).toBe(CARDS.length)
  })

  test('the numbers on the cards are the presets’ and pedals’ own', () => {
    const count = (id: string) => {
      const p = PROFILES.find(x => x.id === id)!.patch
      return [p.ask?.length ?? 0, p.deny?.length ?? 0]
    }
    expect(count('careful')).toEqual([34, 11])
    expect(count('away')).toEqual([37, 11])
    expect(CARDS.find(c => c.id === 'careful')!.writes).toBe(`${count('careful')[0]} ask-first rules and ${count('careful')[1]} block rules in settings.local.json.`)
    expect(CARDS.find(c => c.id === 'away')!.writes).toBe(`${count('away')[0]} ask-first rules and ${count('away')[1]} block rules in settings.local.json.`)
    expect(PEDAL_TIMEOUT.run['after-edit']).toBe(60)
    expect(CARDS.find(c => c.id === 'run-after-edit')!.effect).toContain('up to 60 seconds')
    expect(PEDAL_TIMEOUT.run.finish).toBe(120)
    expect(CARDS.find(c => c.id === 'run-on-finish')!.effect).toContain('up to 120 seconds')
    expect(PEDAL_BEAT['after-edit'].event).toBe('PostToolUse')
    expect(PEDAL_BEAT.finish.event).toBe('Stop')
    expect(PEDAL_BEAT.prompt.event).toBe('UserPromptSubmit')
  })

  test('a stored choice is untrusted: only what this version writes survives', () => {
    expect(checkLive({ doneSound: 'bell', askSound: 'nope', doneSpeak: true, askSpeak: 'yes', extra: 1 })).toEqual({ doneSound: 'bell', doneSpeak: true })
    expect(checkLive(null)).toEqual({})
    expect(checkLive('x')).toEqual({})
  })

  test('the Sound button moves through every sound and back', () => {
    const seen = [nextSound(undefined)]
    for (let i = 0; i < SOUNDS.length; i++) seen.push(nextSound(seen[seen.length - 1]))
    expect(seen).toEqual(['chime', 'knock', 'bell', 'chime'])
  })

  test('the spoken question is one line and cut when long', () => {
    expect(askLine('run npm\n test')).toBe('Claude is asking to run npm test.')
    expect(askLine(`run ${'x'.repeat(200)}`)).toBe(`Claude is asking to run ${'x'.repeat(76)}.`)
  })
})
