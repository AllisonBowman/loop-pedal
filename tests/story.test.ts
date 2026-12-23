import { describe, expect, test } from 'claude-code/testing'
import { askedTo, decidedSentence, messageLine, resultSentence, ruleHome, storyOf, turnSummary } from '../hooks/story'
import type { ActivityRow, SnapshotLayer } from '../types'

const LAYERS: SnapshotLayer[] = [
  { source: 'local', settings: { permissions: { deny: ['Read(**/.env)'], ask: ['Bash(git push *)'] } } },
  { source: 'user', settings: { permissions: { allow: ['Bash(*)', 'Bash(git status)'] } } },
]
const row = (r: Partial<ActivityRow>): ActivityRow => ({ at: 0, tool: 'Bash', subject: 'git status', decision: 'allow', ...r })

describe('the story of a call', () => {
  test('what Claude asked to do, by tool', () => {
    expect(askedTo('Bash', 'git status')).toBe('run git status')
    expect(askedTo('Edit', 'src/a.ts')).toBe('edit src/a.ts')
    expect(askedTo('Write', 'notes.md')).toBe('write notes.md')
    expect(askedTo('Read', '.env')).toBe('read .env')
    expect(askedTo('Grep', 'TODO')).toBe('search for TODO')
    expect(askedTo('WebFetch', 'https://example.com')).toBe('fetch https://example.com')
    expect(askedTo('mcp__gmail__send', '')).toBe('use mcp__gmail__send')
    expect(askedTo('Thing', 'x')).toBe('use Thing on x')
  })

  test('a rule is named with the file that holds it, by exact text in the same list', () => {
    expect(ruleHome('Bash(*)', 'allow', LAYERS)).toBe('You, every project')
    expect(ruleHome('Read(**/.env)', 'deny', LAYERS)).toBe('This project, just you')
    // Same text in another list, or written differently: no file is named.
    expect(ruleHome('Bash(*)', 'deny', LAYERS)).toBeUndefined()
    expect(ruleHome('Bash( * )', 'allow', LAYERS)).toBeUndefined()
  })

  test('who decided: a script, a rule, a setting, a reason, or none named', () => {
    expect(decidedSentence(row({ rule: 'Bash(*)' }), LAYERS)).toBe('The allow rule Bash(*) (in You, every project) let it run without asking you.')
    expect(decidedSentence(row({ decision: 'deny', rule: 'Read(**/.env)' }), LAYERS)).toBe('The block rule Read(**/.env) (in This project, just you) blocked it.')
    expect(decidedSentence(row({ decision: 'ask', rule: 'Bash(npm *)' }), LAYERS)).toBe('The ask-first rule Bash(npm *) made Claude ask you first.')
    expect(decidedSentence(row({ decision: 'deny', hook: '~/.claude/hooks/guard.sh' }), LAYERS)).toBe('A script (hook) blocked it: ~/.claude/hooks/guard.sh.')
    expect(decidedSentence(row({ setting: 'defaultMode' }), LAYERS)).toBe('The setting defaultMode let it run without asking you.')
    expect(decidedSentence(row({ decision: 'ask', reason: 'no rule allows it' }), LAYERS)).toBe('Claude asked you first: no rule allows it.')
    expect(decidedSentence(row({ decision: 'ask' }), LAYERS)).toBe('No rule let it through, so Claude asked you first.')
    expect(decidedSentence(row({ decision: 'deny' }), LAYERS)).toBe('It was blocked; the record names no rule or script.')
    expect(decidedSentence(row({}), LAYERS)).toBe('No rule or script named it, so the permission mode let it run without asking.')
  })

  test('what became of it', () => {
    expect(resultSentence(row({ outcome: 'ran' }))).toBe('It ran.')
    expect(resultSentence(row({}))).toBe('It ran.')
    expect(resultSentence(row({ stopped: true }))).toBe('It was let through, then came back refused.')
    expect(resultSentence(row({ decision: 'deny' }))).toBe("It didn't run.")
    expect(resultSentence(row({ decision: 'ask', outcome: 'ran' }))).toBe('You said yes, and it ran.')
    expect(resultSentence(row({ decision: 'ask', outcome: 'refused' }))).toBe("You said no, so it didn't run.")
    expect(resultSentence(row({ decision: 'ask', outcome: 'ran', stopped: true }))).toBe('You said yes, then it came back refused.')
    expect(resultSentence(row({ decision: 'ask' }))).toBe('Waiting for your answer.')
  })
})

describe('the story of a session', () => {
  test('each call sits under the message it was recorded with, else the latest message before it', () => {
    const turns = [{ id: 't1', at: 100, text: 'first' }, { id: 't2', at: 100, text: 'second' }]
    const acts = [row({ at: 100, turn: 't1', subject: 'a' }), row({ at: 100, turn: 't2', subject: 'b' }), row({ at: 100, turn: 't2', subject: 'c' })]
    const s = storyOf(turns, acts, LAYERS)
    expect(s.map(t => t.calls.map(c => c.row.subject))).toEqual([['a'], ['b', 'c']])
    expect(s.map(t => t.isLast)).toEqual([false, true])
    // Without a turn on the record, time decides; a call before the first message is left out.
    const old = storyOf([{ id: 'x', at: 10, text: 'm1' }, { id: 'y', at: 20, text: 'm2' }], [row({ at: 5 }), row({ at: 12, subject: 'one' }), row({ at: 25, subject: 'two' })], LAYERS)
    expect(old.map(t => t.calls.map(c => c.row.subject))).toEqual([['one'], ['two']])
    expect(old[0]!.calls[0]!.asked).toBe('Claude asked to run one.')
  })

  test('a message is one line, cut with … past its limit', () => {
    expect(messageLine('fix the\n  tests   please')).toBe('fix the tests please')
    expect(messageLine('abcdefghij', 6)).toBe('abcde…')
    // A key pasted into a message is removed before the cut, so no part of it is kept either.
    const key = `ghp_${'a1B2'.repeat(9)}`
    expect(messageLine(`use ${key} to push`)).not.toContain('a1B2')
    expect(messageLine(`use ${key} to push`)).toContain('to push')
    expect(messageLine(`use ${key} to push`, 20)).not.toContain('a1B2')
  })

  test('an earlier message is summed up by what happened to its calls', () => {
    const s = storyOf([{ id: 't', at: 0, text: 'x' }], [row({ turn: 't' }), row({ turn: 't', decision: 'ask' }), row({ turn: 't', decision: 'deny' }), row({ turn: 't' })], LAYERS)
    expect(turnSummary(s[0]!.calls)).toBe('4 tool calls: 2 without asking, 1 asked you, 1 blocked.')
    expect(turnSummary([])).toBe('Claude answered without using a tool.')
  })
})
