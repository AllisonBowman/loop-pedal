import { describe, expect, test } from 'claude-code/testing'

import { LIST_OUTCOME, explainHook, explainRule, firstFew, groupEffects, pathWords } from '../hooks/explain'

const say = (rule: string, source?: 'user' | 'project' | 'local' | 'policy' | 'flag') => { const e = explainRule(rule, source); return `${e.verb} ${e.target}` }

describe('a rule in plain words', () => {
  test('commands: a family, an exact command, or anything', () => {
    expect(say('Bash(git push *)')).toBe('run git push …')
    expect(say('Bash(npm test:*)')).toBe('run npm test …')
    expect(say('Bash(git status)')).toBe('run git status')
    expect(say('Bash(*)')).toBe('run any command at all')
    expect(say('Bash')).toBe('run any command at all')
    expect(say('Bash(git * --force)')).toBe('run commands matching git * --force')
  })

  test('a wildcard with no space before it does not stop at the end of the word', () => {
    // "ls *" and "ls:*" are the ls program; "ls*" is anything starting with those letters, lsof included.
    expect(say('Bash(ls *)')).toBe('run ls …')
    expect(say('Bash(ls:*)')).toBe('run ls …')
    expect(say('Bash(ls*)')).toBe('run commands starting with ls')
    expect(say('Bash(rm*)')).toBe('run commands starting with rm')
  })

  test('files: named anywhere, under a folder, in the project, or exact', () => {
    expect(say('Read(**/.env)')).toBe('read any file named .env in this project')
    expect(say('Read(**/.env.*)')).toBe('read any file matching .env.* in this project')
    expect(say('Read(~/.ssh/**)')).toBe('read anything under ~/.ssh')
    expect(say('Edit(./.claude/**)')).toBe('edit anything under .claude in this project')
    expect(say('Edit(./.mcp.json)')).toBe('edit .mcp.json in this project')
    expect(say('Edit(src/**)')).toBe('edit anything under src in this project')
    expect(say('Read')).toBe('read any file')
    expect(say('Read(~/**)')).toBe('read anything in your home folder')
    expect(say('Read(~/.claude.json)')).toBe('read ~/.claude.json')
    expect(pathWords('//**')).toBe('anything on this computer')
  })

  test('a bare file name is matched at any depth, like a line in .gitignore', () => {
    // Claude Code's permissions page: Read(.env) and Read(**/.env) are the same rule.
    expect(say('Read(.env)')).toBe(say('Read(**/.env)'))
    expect(say('Read(.env)')).toBe('read any file named .env in this project')
    expect(say('Read(*.pem)')).toBe('read any file matching *.pem in this project')
    // With ./ in front it is the one file in the session's folder.
    expect(say('Read(./.env)')).toBe('read .env in this project')
  })

  test('a pattern with no folder of its own stays inside the project', () => {
    // A bare tool name is every file; a wildcard path is only where the session runs.
    expect(say('Edit')).toBe('edit any file')
    for (const rule of ['Edit(*)', 'Edit(**)', 'Edit(**/*)', 'Edit(./**)']) expect(say(rule)).toBe('edit anything in this project')
  })

  test('one leading slash starts at the settings file, not at the disk', () => {
    expect(say('Read(/**)', 'project')).toBe('read anything in this project')
    expect(say('Edit(/src/**)', 'local')).toBe('edit anything under src in this project')
    expect(say('Read(/etc/passwd)', 'project')).toBe('read etc/passwd in this project')
    // In your own settings file the same pattern starts at ~/.claude.
    expect(say('Read(/secrets/**)', 'user')).toBe('read anything under secrets in your ~/.claude folder')
    expect(say('Read(/**)', 'policy')).toBe('read anything beside its settings file')
    // Two slashes are the disk.
    expect(say('Read(//etc/passwd)', 'user')).toBe('read /etc/passwd')
    expect(say('Edit(//etc/**)')).toBe('edit anything under /etc')
  })

  test('a rule names its own tool, not every tool of the same kind', () => {
    // Only Read and Edit rules are about files in general.
    expect(say('ToolSearch')).toBe('use the ToolSearch tool')
    expect(say('LSP')).toBe('use the LSP tool')
    expect(say('NotebookEdit')).toBe('use the NotebookEdit tool')
    expect(say('Write')).toBe('use the Write tool')
    expect(say('Write(*)')).toBe('use the Write tool in this project')
    expect(say('Grep')).toBe('use the Grep tool')
    // Only Agent and Task rules are about helper agents.
    expect(say('SendMessage')).toBe('use the SendMessage tool')
    expect(say('Workflow')).toBe('use the Workflow tool')
    expect(say('Agent')).toBe('start any helper agent')
  })

  test('the web, connected servers, helper agents and tools it does not know', () => {
    expect(say('WebFetch(domain:github.com)')).toBe('fetch pages from github.com')
    expect(say('WebFetch')).toBe('fetch any web page')
    expect(say('WebSearch')).toBe('search the web')
    expect(say('mcp__github__create_issue')).toBe('use create_issue from the github server')
    expect(say('mcp__github')).toBe('use any tool from the github server')
    expect(say('mcp__github__*')).toBe('use any tool from the github server')
    expect(say('Agent(Explore)')).toBe('start the Explore helper agent')
    expect(say('Mystery')).toBe('use the Mystery tool')
    expect(say('*')).toBe('use any tool at all')
    expect(say('not a rule (')).toBe('use whatever matches not a rule (')
  })

  test('a rule Claude Code never applies says so, and is never worded as if it worked', () => {
    // An MCP rule with brackets: the brackets are not dropped to make it read as the whole server.
    expect(explainRule('mcp__github(create_issue)')).toMatchObject({ target: 'mcp__github(create_issue)', dead: 'Claude Code skips an MCP rule that has brackets' })
    expect(explainRule('Bash(command:rm *)').dead).toBe("Claude Code ignores a rule on a tool's own field, such as command: or path:")
    // File rules count only as Edit(…) and Read(…).
    expect(explainRule('Write(./.claude/**)').dead).toBe('a path rule counts only when written as Edit(…), not Write(…)')
    expect(explainRule('NotebookEdit(docs/**)').dead).toBe('a path rule counts only when written as Edit(…), not NotebookEdit(…)')
    expect(explainRule('Grep(docs/**)').dead).toBe('a path rule counts only when written as Read(…), not Grep(…)')
    // The same rules that work.
    for (const rule of ['mcp__github__create_issue', 'Bash(rm *)', 'Edit(./.claude/**)', 'Read(docs/**)', 'Write', 'Write(*)']) expect(explainRule(rule).dead).toBeUndefined()
  })

  test('says why it matters when there is something to say, and nothing when there is not', () => {
    expect(explainRule('Read(**/.env)').why).toBe('reads secrets')
    expect(explainRule('Bash(git push *)').why).toBe('publishes to a remote')
    expect(explainRule('Bash(npm test *)').why).toBe("runs your project's scripts")
    expect(explainRule('Bash(git status)').why).toBe('')
    expect(explainRule('Bash(curl *)').why).toBe('')
    expect(explainRule('WebFetch').why).toBe('')
  })

  test('a rule that lets any command through never loses its warning', () => {
    for (const name of ['sudo', 'env', 'bash', 'python']) expect(explainRule(`Bash(${name} *)`).why).toBe(`any ${name} command: it can run anything`)
    expect(explainRule('Edit').why).toBe('edit files anywhere, not just the project')
    expect(explainRule('Read').why).toBe('read any file, secrets included')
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
    expect(groups[0]?.targets).toEqual(['any file named .env in this project', 'anything under ~/.ssh'])
    expect(groups[0]?.whys).toEqual(['reads secrets'])
    expect(groupEffects([])).toEqual([])
  })

  test('the headings are about a call that matches, never a promise about the act', () => {
    expect(LIST_OUTCOME).toEqual({ deny: 'Refused if Claude tries to', ask: "You're asked if Claude tries to", allow: 'Not asked if Claude tries to' })
    const [files, commands, asked, allowed] = groupEffects([
      { list: 'deny', rule: 'Read(./.env)' },
      { list: 'deny', rule: 'Bash(rm -rf *)' },
      { list: 'ask', rule: 'Bash(git push *)' },
      { list: 'allow', rule: 'Bash(npm test *)' },
    ])
    // `rm -fr`, `find -delete` and `/bin/rm -rf` are the same act and do not match "rm -rf".
    expect(commands?.caveat).toBe('A command rule matches the command as written: the same act written another way gets through.')
    expect(asked?.caveat).toBe(commands?.caveat)
    expect(files?.caveat).toBe('Some shell commands can still reach files these rules cover.')
    // Nothing gets past an allow rule, so it carries no such note.
    expect(allowed?.caveat).toBeUndefined()
  })

  test('rules with no effect stay in the count and get a row of their own', () => {
    const groups = groupEffects([
      { list: 'deny', rule: 'Read(**/.env)' },
      { list: 'deny', rule: 'mcp__github(create_issue)' },
      { list: 'deny', rule: 'Write(./.claude/**)' },
      { list: 'allow', rule: 'mcp__github(create_issue)' },
    ])
    expect(groups.map(g => `${g.list} ${g.verb} ${g.count}`)).toEqual(['deny read 1', 'deny no effect 2', 'allow no effect 1'])
    const dead = groups[1]!
    expect(dead.dead).toBe(true)
    expect(dead.targets).toEqual(['mcp__github(create_issue)', 'Write(./.claude/**)'])
    expect(dead.whys).toEqual(['Claude Code skips an MCP rule that has brackets', 'a path rule counts only when written as Edit(…), not Write(…)'])
    // Every rule is in exactly one group, so a list still adds up to its count.
    expect(groups.filter(g => g.list === 'deny').reduce((a, g) => a + g.count, 0)).toBe(3)
  })

  test('an allow rule that a block or an ask always beats is shown as having no effect', () => {
    const groups = groupEffects([
      { list: 'ask', rule: 'Bash(gh *)' },
      { list: 'ask', rule: 'Bash(git push *)' },
      { list: 'deny', rule: 'Read' },
      { list: 'allow', rule: 'Bash(gh pr view *)' },
      { list: 'allow', rule: 'Bash(git push *)' },
      { list: 'allow', rule: 'Read(docs/**)' },
      { list: 'allow', rule: 'Bash(git status)' },
      { list: 'allow', rule: 'Bash(ghost *)' },
    ])
    const allowed = groups.filter(g => g.list === 'allow')
    expect(allowed.map(g => `${g.verb} ${g.count}`)).toEqual(['run 2', 'no effect 3'])
    // "gh *" stops at the word, so it does not take in ghost.
    expect(allowed[0]?.targets).toEqual(['ghost …', 'git status'])
    expect(allowed[1]?.targets).toEqual(['Bash(gh pr view *)', 'Bash(git push *)', 'Read(docs/**)'])
    expect(allowed[1]?.whys).toEqual(['an ask-first rule also matches, and asking wins', 'a blocking rule also matches, and blocking wins'])
    // A wider allow is not beaten by a narrower ask: only part of it asks.
    expect(groupEffects([{ list: 'ask', rule: 'Bash(git push *)' }, { list: 'allow', rule: 'Bash(git *)' }]).map(g => `${g.list} ${g.verb}`)).toEqual(['ask run', 'allow run'])
  })

  test('the widest rule comes first, so a short row never hides it', () => {
    const [group] = groupEffects(['Bash(npm test *)', 'Bash(git status)', 'Bash(ls *)', 'Bash(cat *)', 'Bash'].map(rule => ({ list: 'allow' as const, rule })))
    expect(group?.targets[0]).toBe('any command at all')
    expect(firstFew(group!.targets, 4)).toMatch(/^any command at all · /)
    const [edits] = groupEffects(['Edit(a/**)', 'Edit(b/**)', 'Edit(c/**)', 'Edit(README.md)', 'Edit(~/**)', 'Edit'].map(rule => ({ list: 'allow' as const, rule })))
    expect(edits?.targets.slice(0, 2)).toEqual(['any file', 'anything in your home folder'])
  })

  test('a long list is cut with a count of what was left off', () => {
    expect(firstFew(['a', 'b'], 4)).toBe('a · b')
    expect(firstFew(['a', 'b', 'c', 'd', 'e', 'f'], 4)).toBe('a · b · c · d · +2 more')
  })
})

describe('a script in plain words', () => {
  test('says when it runs, on what, and what it can do', () => {
    expect(explainHook({ event: 'PreToolUse', matcher: 'Bash' })).toBe('Runs before a command (Bash). It can stop it, change it, or approve what no rule covers')
    expect(explainHook({ event: 'PreToolUse', matcher: '' })).toBe('Runs before any tool. It can stop it, change it, or approve what no rule covers')
    expect(explainHook({ event: 'PreToolUse', matcher: 'mcp__.*' })).toBe('Runs before a tool matching mcp__.*. It can stop it, change it, or approve what no rule covers')
    expect(explainHook({ event: 'PostToolUse', matcher: 'Edit|Write|NotebookEdit' })).toBe('Runs after a file edit, and can tell Claude what it found')
    expect(explainHook({ event: 'UserPromptSubmit', matcher: '', isNote: true })).toBe('Adds a note to every message you send')
    expect(explainHook({ event: 'UserPromptSubmit', matcher: '' })).toBe('Runs on every message you send. It can add to it or refuse it')
    expect(explainHook({ event: 'SubagentStop', matcher: '' })).toBe('Runs when a helper agent finishes, and can send it back to work')
    expect(explainHook({ event: 'SomethingNew', matcher: '' })).toBe('Runs on SomethingNew')
  })

  test('a matcher is named for the tools it holds, not for every tool of that kind', () => {
    expect(explainHook({ event: 'PostToolUse', matcher: 'Edit|Write' })).toBe('Runs after a file edit, and can tell Claude what it found')
    // One edit tool is not every edit; one search tool is not every read.
    expect(explainHook({ event: 'PostToolUse', matcher: 'Write' })).toBe('Runs after Write, and can tell Claude what it found')
    expect(explainHook({ event: 'PostToolUse', matcher: 'Grep|ToolSearch' })).toBe('Runs after Grep or ToolSearch, and can tell Claude what it found')
    expect(explainHook({ event: 'PostToolUse', matcher: '|' })).toBe('Runs after any tool, and can tell Claude what it found')
  })

  test('a script at session start says what it prints reaches Claude, and which starts it runs on', () => {
    expect(explainHook({ event: 'SessionStart', matcher: '' })).toBe('Runs when a session starts. What it prints goes to Claude')
    expect(explainHook({ event: 'SessionStart', matcher: 'compact' })).toBe('Runs when a session starts (only after the conversation is shortened). What it prints goes to Claude')
    expect(explainHook({ event: 'SessionStart', matcher: 'startup|resume', isNote: true })).toBe('Gives Claude a note when a session starts (only a new session or a resumed session)')
    expect(explainHook({ event: 'SessionStart', matcher: 'odd.*' })).toBe('Runs when a session starts (only for odd.*). What it prints goes to Claude')
  })

  test("a failing pedal can't send Claude back, block a message or report to Claude", () => {
    expect(explainHook({ event: 'Stop', matcher: '' })).toBe('Runs when Claude finishes, and can send it back to work')
    expect(explainHook({ event: 'Stop', matcher: '', isPedal: true })).toBe("Runs when Claude finishes. A failure can't send Claude back")
    expect(explainHook({ event: 'PostToolUse', matcher: 'Edit|Write|NotebookEdit', isPedal: true })).toBe("Runs after a file edit. A failure isn't reported to Claude")
    expect(explainHook({ event: 'UserPromptSubmit', matcher: '', isPedal: true })).toBe("Runs on every message you send. What it prints goes to Claude; a failure can't refuse the message")
  })

  test('a script that never runs says so, in place of what it would have done', () => {
    expect(explainHook({ event: 'PreToolUse', matcher: 'Bash', never: 'all scripts are switched off (disableAllHooks)' })).toBe('Never runs: all scripts are switched off (disableAllHooks)')
  })
})
