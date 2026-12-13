import { describe, expect, test } from 'claude-code/testing'

import { explainHook, explainRule, firstFew, groupEffects, pathWords } from '../hooks/explain'

const say = (rule: string) => { const e = explainRule(rule); return `${e.verb} ${e.target}` }

describe('a rule in plain words', () => {
  test('commands: a family, an exact command, or anything', () => {
    expect(say('Bash(git push *)')).toBe('run git push …')
    expect(say('Bash(npm test:*)')).toBe('run npm test …')
    expect(say('Bash(git status)')).toBe('run git status')
    expect(say('Bash(*)')).toBe('run any command at all')
    expect(say('Bash')).toBe('run any command at all')
    expect(say('Bash(git * --force)')).toBe('run commands matching git * --force')
  })

  test('files: named anywhere, under a folder, in the project, or exact', () => {
    expect(say('Read(**/.env)')).toBe('read any file named .env')
    expect(say('Read(**/.env.*)')).toBe('read any file matching .env.*')
    expect(say('Read(~/.ssh/**)')).toBe('read anything under ~/.ssh')
    expect(say('Edit(./.claude/**)')).toBe('edit anything under .claude in this project')
    expect(say('Edit(./.mcp.json)')).toBe('edit .mcp.json in this project')
    expect(say('Write(src/**)')).toBe('write anything under src')
    expect(say('Read')).toBe('read any file')
    expect(say('Read(~/**)')).toBe('read anything in your home folder')
    expect(pathWords('//**')).toBe('anything on this computer')
  })

  test('the web, connected servers, helper agents and tools it does not know', () => {
    expect(say('WebFetch(domain:github.com)')).toBe('fetch pages from github.com')
    expect(say('WebFetch')).toBe('fetch any web page')
    expect(say('WebSearch')).toBe('search the web')
    expect(say('mcp__github__create_issue')).toBe('use create_issue from the github server')
    expect(say('mcp__github')).toBe('use any tool from the github server')
    expect(say('Agent(Explore)')).toBe('start the Explore helper agent')
    expect(say('Mystery')).toBe('use the Mystery tool')
    expect(say('*')).toBe('use any tool at all')
    expect(say('not a rule (')).toBe('use whatever matches not a rule (')
  })

  test('says why it matters when there is something to say, and nothing when there is not', () => {
    expect(explainRule('Read(**/.env)').why).toBe('reads secrets')
    expect(explainRule('Bash(git push *)').why).toBe('publishes to a remote')
    expect(explainRule('Bash(npm test *)').why).toBe("runs your project's scripts")
    expect(explainRule('Bash(git status)').why).toBe('')
    expect(explainRule('Bash(curl *)').why).toBe('')
    expect(explainRule('WebFetch').why).toBe('')
  })
})

describe('rules grouped by what they cause', () => {
  test('one group per list and kind of action, blocked first, with distinct targets and reasons', () => {
    const groups = groupEffects([
      { list: 'allow', rule: 'Bash(npm test *)' },
      { list: 'deny', rule: 'Read(**/.env)' },
      { list: 'deny', rule: 'Read(~/.ssh/**)' },
      { list: 'ask', rule: 'Bash(git push *)' },
      { list: 'deny', rule: 'Bash(rm -rf *)' },
      { list: 'deny', rule: 'Read(**/.env)' },
    ])
    expect(groups.map(g => `${g.list} ${g.verb} ${g.count}`)).toEqual(['deny read 3', 'deny run 1', 'ask run 1', 'allow run 1'])
    expect(groups[0]?.targets).toEqual(['any file named .env', 'anything under ~/.ssh'])
    expect(groups[0]?.whys).toEqual(['reads secrets'])
    expect(groupEffects([])).toEqual([])
  })

  test('a long list is cut with a count of what was left off', () => {
    expect(firstFew(['a', 'b'], 4)).toBe('a · b')
    expect(firstFew(['a', 'b', 'c', 'd', 'e', 'f'], 4)).toBe('a · b · c · d · +2 more')
  })
})

describe('a script in plain words', () => {
  test('says when it runs, on what, and what it can do', () => {
    expect(explainHook({ event: 'PreToolUse', matcher: 'Bash' })).toBe('Runs before a command (Bash), and can stop it')
    expect(explainHook({ event: 'PreToolUse', matcher: '' })).toBe('Runs before any tool, and can stop it')
    expect(explainHook({ event: 'PreToolUse', matcher: 'mcp__.*' })).toBe('Runs before a tool matching mcp__.*, and can stop it')
    expect(explainHook({ event: 'PostToolUse', matcher: 'Edit|Write|NotebookEdit' })).toBe('Runs after a file edit, and can tell Claude what it found')
    expect(explainHook({ event: 'UserPromptSubmit', matcher: '', isNote: true })).toBe('Adds a note to every message you send')
    expect(explainHook({ event: 'UserPromptSubmit', matcher: '' })).toBe('Runs on every message you send, and can refuse it')
    expect(explainHook({ event: 'SomethingNew', matcher: '' })).toBe('Runs on SomethingNew')
  })

  test("only a script Loop Pedal didn't write can send Claude back to work", () => {
    expect(explainHook({ event: 'Stop', matcher: '' })).toBe('Runs when Claude finishes, and can send it back to work')
    expect(explainHook({ event: 'Stop', matcher: '', isPedal: true })).toBe("Runs when Claude finishes. It can't send Claude back")
  })
})
