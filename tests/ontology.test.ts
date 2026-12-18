import { describe, expect, test } from 'claude-code/testing'

import { ACT_CLASSES, ACT_INFO, STEP_CLASS, STEP_CLASSES, STEP_INFO, actClassOf, hereParts, tallyActs } from '../hooks/ontology'
import type { BeatSetup } from '../hooks/ontology'
import { loopSvg } from '../hooks/loopsvg'
import { actsAlt, actsSvg } from '../hooks/pictures'

const NONE: BeatSetup = { scripts: 0, notes: 0, editOnly: 0, deny: 0, ask: 0, allow: 0 }

describe('step classes', () => {
  test('every beat of the loop is exactly one class, and every class is used', () => {
    expect(STEP_CLASS).toEqual({ start: 'prepare', prompt: 'receive', before: 'gate', tool: 'act', after: 'check', finish: 'handback' })
    expect([...new Set(Object.values(STEP_CLASS))].sort()).toEqual([...STEP_CLASSES].sort())
    for (const c of STEP_CLASSES) {
      expect(STEP_INFO[c].name.length).toBeGreaterThan(0)
      expect(STEP_INFO[c].does.endsWith('.')).toBe(true)
      expect(STEP_INFO[c].scripts.endsWith('.')).toBe(true)
    }
  })

  test('only the Gate says a script can stop the tool', () => {
    const stoppers = STEP_CLASSES.filter(c => /can stop the tool/.test(STEP_INFO[c].scripts))
    expect(stoppers).toEqual(['gate'])
  })
})

describe('act classes', () => {
  test('tools fall into the class of what they do', () => {
    expect(actClassOf('Read')).toBe('look')
    expect(actClassOf('Grep')).toBe('look')
    expect(actClassOf('Edit')).toBe('change')
    expect(actClassOf('Write')).toBe('change')
    expect(actClassOf('Bash')).toBe('run')
    expect(actClassOf('WebFetch')).toBe('reach')
    expect(actClassOf('Agent')).toBe('delegate')
    expect(actClassOf('mcp__github__create_issue')).toBe('connect')
    expect(actClassOf('TodoWrite')).toBe('organise')
  })

  test('an unknown or hostile tool name is Other, never guessed and never a prototype key', () => {
    for (const tool of ['', 'Reader', 'bash', 'constructor', '__proto__', 'toString', '</text><script>', 42, null, undefined]) expect(actClassOf(tool)).toBe('other')
  })

  test('a tally counts each call once', () => {
    const t = tallyActs(['Read', 'Read', 'Bash', 'mcp__x__y', 'Nope'])
    expect(t).toEqual({ look: 2, change: 0, run: 1, reach: 0, delegate: 0, connect: 1, organise: 0, other: 1 })
    expect(ACT_CLASSES.reduce((a, c) => a + t[c], 0)).toBe(5)
  })
})

describe('what a step does here', () => {
  test('a step with nothing set says what happens by default', () => {
    expect(hereParts('start', NONE)).toEqual(['nothing added'])
    expect(hereParts('prompt', NONE)).toEqual(['goes straight to Claude'])
    expect(hereParts('after', NONE)).toEqual(['result goes straight back'])
    expect(hereParts('finish', NONE)).toEqual(['straight back to you'])
    expect(hereParts('tool', NONE)).toEqual([])
  })

  test('the Gate always shows the whole decision, even at zero', () => {
    expect(hereParts('before', NONE)).toEqual(['0 scripts can stop it', '0 blocked', '0 ask first', '0 allowed'])
    expect(hereParts('before', { ...NONE, scripts: 1, deny: 4, ask: 3, allow: 12 })).toEqual(['1 script can stop it', '4 blocked', '3 ask first', '12 allowed'])
  })

  test('notes and scripts are told apart, and edit-only scripts say so', () => {
    expect(hereParts('prompt', { ...NONE, scripts: 3, notes: 2 })).toEqual(['2 notes added', '1 script can refuse it'])
    expect(hereParts('start', { ...NONE, scripts: 1, notes: 1 })).toEqual(['1 note for Claude'])
    expect(hereParts('after', { ...NONE, scripts: 3, editOnly: 2 })).toEqual(['2 scripts after edits', '1 script after tools'])
    expect(hereParts('finish', { ...NONE, scripts: 2 })).toEqual(['2 scripts run first'])
    // One script: the verb agrees.
    expect(hereParts('finish', { ...NONE, scripts: 1 })).toEqual(['1 script runs first'])
    expect(hereParts('start', { ...NONE, scripts: 1 })).toEqual(['1 script runs'])
    expect(hereParts('start', { ...NONE, scripts: 3, notes: 1 })).toEqual(['1 note for Claude', '2 scripts run'])
  })
})

describe('the classes, drawn', () => {
  test('the ring tags each step with its class, and the Act step with the last kind of action', () => {
    const svg = loopSvg({ now: 'tool', counts: { start: 1 }, looped: {}, laps: 1, act: 'run' })
    for (const cls of ['PREPARE', 'RECEIVE', 'GATE', 'ACT', 'CHECK', 'HAND BACK']) expect(svg).toContain(`>${cls}<`)
    expect(svg).toContain('last: Run')
    // A class that isn't one never reaches the markup.
    const odd = loopSvg({ now: null, counts: {}, looped: {}, laps: 0, act: '</text><script>' as never })
    expect(odd).toContain('the tool itself')
    expect(odd).not.toContain('script>')
  })

  test('the actions chart draws only the classes that were used', () => {
    const svg = actsSvg(tallyActs(['Read', 'Bash', 'Bash']))
    expect(svg).toContain(`>${ACT_INFO.look.name}<`)
    expect(svg).toContain(`>${ACT_INFO.run.name}<`)
    expect(svg).not.toContain(`>${ACT_INFO.change.name}<`)
    expect(actsAlt(tallyActs(['Read', 'Bash', 'Bash']))).toBe('Actions that ran this session, by class: Look 1, Run 2.')
    // Once older calls have dropped off the list, the words say which calls are counted.
    expect(actsAlt(tallyActs(['Read']), 150)).toBe('Actions that ran in the last 150 tool calls, by class: Look 1.')
    expect(actsSvg(tallyActs([]))).toContain('No actions yet this session')
  })
})
