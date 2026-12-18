import { describe, expect, test } from 'claude-code/testing'

import { LIST_OUTCOME, explainHook, explainRule, firstFew, groupEffects, pathWords } from '../hooks/explain'

const say = (rule: string, source?: 'user' | 'project' | 'local' | 'policy' | 'flag', list?: 'allow' | 'ask' | 'deny') => { const e = explainRule(rule, source, list); return `${e.verb} ${e.target}` }
/** What groupEffects makes of some rules, one line per group: "allow no effect: a · b". */
const groupsOf = (rules: { list: 'allow' | 'ask' | 'deny'; rule: string; source?: 'user' | 'project' | 'local' | 'policy' | 'flag' }[]) => groupEffects(rules).map(g => `${g.list} ${g.verb}: ${g.targets.join(' · ')}`)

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

  test('a path with ".." in it is shown exactly as written, with no place named', () => {
    // Claude Code's pages do not say what ".." does in a pattern, so none of these says where it ends up.
    expect(say('Read(../**)')).toBe('read paths matching ../**')
    expect(say('Edit(../other/**)')).toBe('edit paths matching ../other/**')
    expect(say('Read(../notes.txt)')).toBe('read paths matching ../notes.txt')
    expect(say('Read(..)')).toBe('read paths matching ..')
    // The ".." need not come first, and the pattern keeps the prefix it was written with.
    expect(say('Read(a/../../b.txt)', 'project')).toBe('read paths matching a/../../b.txt')
    expect(say('Read(src/../../other/**)', 'project')).toBe('read paths matching src/../../other/**')
    for (const source of ['user', 'project', 'policy', 'flag'] as const) expect(say('Read(/../x/**)', source)).toBe('read paths matching /../x/**')
    expect(say('Edit(/../../etc/hosts)', 'policy')).toBe('edit paths matching /../../etc/hosts')
    expect(say('Read(~/../x)')).toBe('read paths matching ~/../x')
    expect(say('Read(//tmp/../etc/**)')).toBe('read paths matching //tmp/../etc/**')
    // So a single slash and no slash never read the same.
    expect(say('Read(/../x)', 'user')).not.toBe(say('Read(../x)', 'project'))
    // Two dots inside a name are not a step up.
    expect(say('Read(notes..txt)')).toBe('read any file named notes..txt in this project')
    expect(say('Read(a/b..c/**)')).toBe('read anything under a/b..c in this project')
  })

  test('a path with one leading slash in a launch flag or managed file starts beside that file', () => {
    expect(say('Read(/x/**)', 'flag')).toBe('read anything under x beside its settings file')
    expect(say('Read(/x/**)', 'policy')).toBe('read anything under x beside its settings file')
  })

  test('only the bare tool and a lone "*" are every command', () => {
    expect(say('Bash')).toBe('run any command at all')
    expect(say('Bash(*)')).toBe('run any command at all')
    expect(say('PowerShell(*)')).toBe('run any command at all')
    // "* *" needs a space in the command, so it is not every command. Neither is any pattern the pages give no meaning.
    expect(say('Bash(* *)')).toBe('run commands matching * *')
    expect(say('Bash(* * *)')).toBe('run commands matching * * *')
    expect(say('Bash(**)')).toBe('run commands matching **')
    expect(say('Bash(:*)')).toBe('run commands matching :*')
    expect(say('Bash( *)')).toBe('run commands matching *')
    expect(say('Bash()')).toBe('use whatever matches Bash()')
    // ":" is a command of its own (the shell's do-nothing).
    expect(say('Bash(:)')).toBe('run :')
    expect(say('Bash(: *)')).toBe('run : …')
  })

  test('a rule names its own tool, not every tool of the same kind', () => {
    // Only Read and Edit rules are about files in general.
    expect(say('ToolSearch')).toBe('use the ToolSearch tool')
    expect(say('LSP')).toBe('use the LSP tool')
    expect(say('NotebookEdit')).toBe('use the NotebookEdit tool')
    expect(say('Write')).toBe('use the Write tool')
    // Tool(*) is given a reading only where Claude Code's pages give one: an allow rule on Write or NotebookEdit.
    expect(say('Write(*)', 'project', 'allow')).toBe('use the Write tool in this project')
    expect(say('NotebookEdit(*)', 'project', 'allow')).toBe('use the NotebookEdit tool in this project')
    // Anywhere else it is shown as written, not as the whole tool.
    expect(say('Write(*)')).toBe('use whatever matches Write(*)')
    for (const list of ['deny', 'ask'] as const) for (const tool of ['Write', 'NotebookEdit']) expect(say(`${tool}(*)`, 'project', list)).toBe(`use whatever matches ${tool}(*)`)
    for (const list of ['allow', 'ask', 'deny'] as const) for (const tool of ['Grep', 'Glob', 'MultiEdit']) expect(say(`${tool}(*)`, 'project', list)).toBe(`use whatever matches ${tool}(*)`)
    expect(say('Task(Explore)')).toBe('start the Explore helper agent')
    expect(say('Agent')).toBe('start any helper agent')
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
    // A bare tool name pre-approves paths outside the working directories too; Edit(*) does not.
    for (const tool of ['Edit', 'Write', 'NotebookEdit']) expect(explainRule(tool, 'project', 'allow').why).toBe('edit files anywhere, not just the project')
    expect(explainRule('Edit(*)', 'project', 'allow').why).toBe('')
    expect(say('Edit(*)', 'project', 'allow')).toBe('edit anything in this project')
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

  test('a rule on each of a tool\'s own fields is called out, and so is a path on each tool that ignores one', () => {
    const own = "Claude Code ignores a rule on a tool's own field, such as command: or path:"
    for (const rule of ['Bash(command:rm *)', 'Read(path:/etc)', 'Read(file_path:/etc)', 'WebFetch(url:https://example.com)', 'NotebookEdit(notebook_path:a.ipynb)']) expect(explainRule(rule).dead).toBe(own)
    for (const tool of ['Write', 'NotebookEdit', 'MultiEdit']) expect(explainRule(`${tool}(docs/**)`).dead).toBe(`a path rule counts only when written as Edit(…), not ${tool}(…)`)
    for (const tool of ['Grep', 'Glob']) expect(explainRule(`${tool}(docs/**)`).dead).toBe(`a path rule counts only when written as Read(…), not ${tool}(…)`)
  })

  test('a command family beats only the commands it matches', () => {
    // "npm run test *" stops at the word, so "npm run test:unit" is another command and stays allowed.
    expect(groupsOf([{ list: 'ask', rule: 'Bash(npm run test *)' }, { list: 'allow', rule: 'Bash(npm run test:unit)' }, { list: 'allow', rule: 'Bash(npm run test:unit *)' }])).toEqual(['ask run: npm run test …', 'allow run: npm run test:unit · npm run test:unit …'])
    expect(groupsOf([{ list: 'ask', rule: 'Bash(rake db *)' }, { list: 'allow', rule: 'Bash(rake db:migrate)' }])[1]).toBe('allow run: rake db:migrate')
    expect(groupsOf([{ list: 'deny', rule: 'Bash(yarn deploy:*)' }, { list: 'allow', rule: 'Bash(yarn deploy:staging)' }])[1]).toBe('allow run: yarn deploy:staging')
    // The other spelling of the same family, the bare word, and a longer command are all inside it.
    expect(groupsOf([{ list: 'ask', rule: 'Bash(git push *)' }, { list: 'allow', rule: 'Bash(git push:*)' }, { list: 'allow', rule: 'Bash(git push)' }, { list: 'allow', rule: 'Bash(git push origin main)' }])[1]).toBe('allow no effect: Bash(git push:*) · Bash(git push) · Bash(git push origin main)')
    // No space before the wildcard: every command that starts with those letters.
    expect(groupsOf([{ list: 'ask', rule: 'Bash(gh*)' }, { list: 'allow', rule: 'Bash(ghost *)' }])[1]).toBe('allow no effect: Bash(ghost *)')
    // ":" is one command, not every command.
    expect(groupsOf([{ list: 'deny', rule: 'Bash(:)' }, { list: 'allow', rule: 'Bash(npm test *)' }])[1]).toBe('allow run: npm test …')
    expect(groupsOf([{ list: 'deny', rule: 'Bash(: *)' }, { list: 'allow', rule: 'Bash(npm test *)' }])[1]).toBe('allow run: npm test …')
    // Every command, and every tool.
    expect(groupsOf([{ list: 'ask', rule: 'Bash(*)' }, { list: 'allow', rule: 'Bash(npm test *)' }])[1]).toBe('allow no effect: Bash(npm test *)')
    expect(groupsOf([{ list: 'deny', rule: '*' }, { list: 'allow', rule: 'Read(docs/**)' }])[1]).toBe('allow no effect: Read(docs/**)')
  })

  test('the same path in two settings files is the same rule only when both start in the same folder', () => {
    // One leading slash starts at the file that holds the rule: ~/.claude for yours, the project for the project's.
    const split = groupEffects([{ list: 'ask', rule: 'Edit(/docs/**)', source: 'user' }, { list: 'allow', rule: 'Edit(/docs/**)', source: 'project' }])
    expect(split.map(g => `${g.list} ${g.verb}: ${g.targets.join(' · ')}`)).toEqual(['ask edit: anything under docs in your ~/.claude folder', 'allow edit: anything under docs in this project'])
    expect(groupsOf([{ list: 'deny', rule: 'Read(/secrets/**)', source: 'policy' }, { list: 'allow', rule: 'Read(/secrets/**)', source: 'local' }])[1]).toBe('allow read: anything under secrets in this project')
    // The project's two files share a folder, and so does a rule given no file at all.
    expect(groupsOf([{ list: 'ask', rule: 'Edit(/docs/**)', source: 'project' }, { list: 'allow', rule: 'Edit(/docs/**)', source: 'local' }])[1]).toBe('allow no effect: Edit(/docs/**)')
    expect(groupsOf([{ list: 'ask', rule: 'Edit(/docs/**)' }, { list: 'allow', rule: 'Edit(/docs/**)', source: 'project' }])[1]).toBe('allow no effect: Edit(/docs/**)')
    // Two slashes are the disk wherever the rule sits.
    expect(groupsOf([{ list: 'deny', rule: 'Read(//etc/**)', source: 'user' }, { list: 'allow', rule: 'Read(//etc/**)', source: 'project' }])[1]).toBe('allow no effect: Read(//etc/**)')
    // A file named at launch starts in its own folder: not the project's, and not the managed file's.
    expect(groupsOf([{ list: 'deny', rule: 'Read(/secrets/**)', source: 'flag' }, { list: 'allow', rule: 'Read(/secrets/**)', source: 'project' }])).toEqual(['deny read: anything under secrets beside its settings file', 'allow read: anything under secrets in this project'])
    expect(groupsOf([{ list: 'deny', rule: 'Read(/secrets/**)', source: 'flag' }, { list: 'allow', rule: 'Read(/secrets/**)', source: 'policy' }])[1]).toBe('allow read: anything under secrets beside its settings file')
    expect(groupsOf([{ list: 'deny', rule: 'Read(/secrets/**)', source: 'flag' }, { list: 'allow', rule: 'Read(/secrets/**)', source: 'flag' }])[1]).toBe('allow no effect: Read(/secrets/**)')
    // Nor your ~/.claude folder's.
    expect(groupsOf([{ list: 'deny', rule: 'Read(/secrets/**)', source: 'flag' }, { list: 'allow', rule: 'Read(/secrets/**)', source: 'user' }])[1]).toBe('allow read: anything under secrets in your ~/.claude folder')
    expect(groupsOf([{ list: 'deny', rule: 'Read(/secrets/**)', source: 'user' }, { list: 'allow', rule: 'Read(/secrets/**)', source: 'flag' }])[1]).toBe('allow read: anything under secrets beside its settings file')
  })

  test('empty brackets are shown as written on every tool, and never read as the whole tool', () => {
    for (const rule of ['Bash()', 'PowerShell( )', 'Edit()', 'Read()', 'Read( )', 'WebFetch()', 'WebSearch()', 'Agent()', 'Task()', 'Skill()']) {
      for (const list of ['deny', 'ask', 'allow'] as const) expect(say(rule, 'project', list)).toBe(`use whatever matches ${rule}`)
    }
    // The bare tool still reads as the whole tool, and beats; the same tool with empty brackets beats nothing.
    expect(groupsOf([{ list: 'deny', rule: 'Edit' }, { list: 'allow', rule: 'Edit(docs/**)' }])).toEqual(['deny edit: any file', 'allow no effect: Edit(docs/**)'])
    expect(groupsOf([{ list: 'deny', rule: 'Edit()' }, { list: 'allow', rule: 'Edit(docs/**)' }])).toEqual(['deny use: whatever matches Edit()', 'allow edit: anything under docs in this project'])
    expect(groupsOf([{ list: 'deny', rule: 'Read()' }, { list: 'allow', rule: 'Read(a.txt)' }])).toEqual(['deny use: whatever matches Read()', 'allow read: any file named a.txt in this project'])
    // Nor is such a rule ranked as the whole tool or the whole project: beside another rule shown as written it keeps its place.
    expect(groupsOf([{ list: 'allow', rule: 'Edit(!a.txt)' }, { list: 'allow', rule: 'Edit()' }])).toEqual(['allow use: whatever matches Edit(!a.txt) · whatever matches Edit()'])
    expect(groupsOf([{ list: 'allow', rule: 'Read(!a.txt)' }, { list: 'allow', rule: 'Read( )' }])).toEqual(['allow use: whatever matches Read(!a.txt) · whatever matches Read( )'])
    // The warning for a wildcard-only command pattern belongs to To check; the row here says only what the rule is.
    for (const rule of ['Bash(* *)', 'Bash(:*)', 'Bash(**)', 'Bash()']) expect(explainRule(rule, 'project', 'allow').why).toBe('')
    // A row of four never puts such a rule first as if it were the whole tool, and never hides the bare tool behind it.
    const pages = ['WebFetch(domain:a.com)', 'WebFetch(domain:b.com)', 'WebFetch(domain:c.com)', 'WebFetch(domain:d.com)']
    const withEmpty = groupEffects([...pages, 'WebFetch()'].map(rule => ({ list: 'allow' as const, rule, source: 'project' as const })))
    expect(withEmpty.map(g => `${g.verb}: ${firstFew(g.targets, 4)}`)).toEqual(['fetch: pages from a.com · pages from b.com · pages from c.com · pages from d.com', 'use: whatever matches WebFetch()'])
    expect(firstFew(groupEffects([...pages, 'WebFetch'].map(rule => ({ list: 'allow' as const, rule, source: 'project' as const })))[0]?.targets ?? [], 4)).toBe('any web page · pages from a.com · pages from b.com · pages from c.com · +1 more')
  })

  test('a pattern that is not certain to be every command never beats another rule', () => {
    // "* *" needs a space, so ls and pwd are not matched by it and stay allowed.
    expect(groupsOf([{ list: 'deny', rule: 'Bash(* *)' }, { list: 'allow', rule: 'Bash(ls)' }, { list: 'allow', rule: 'Bash(pwd)' }, { list: 'allow', rule: 'Bash(git status)' }])).toEqual(['deny run: commands matching * *', 'allow run: ls · pwd · git status'])
    expect(groupsOf([{ list: 'deny', rule: 'Bash(* * *)' }, { list: 'ask', rule: 'Bash(ls)' }, { list: 'allow', rule: 'Bash(git status)' }])).toEqual(['deny run: commands matching * * *', 'ask run: ls', 'allow run: git status'])
    // A pattern the pages give no meaning is shown as written on its own row, and the allow beside it stands.
    expect(groupsOf([{ list: 'deny', rule: 'Bash(:*)' }, { list: 'allow', rule: 'Bash(npm test *)' }])).toEqual(['deny run: commands matching :*', 'allow run: npm test …'])
    expect(groupsOf([{ list: 'deny', rule: 'Bash()' }, { list: 'allow', rule: 'Bash(npm test *)' }])).toEqual(['deny use: whatever matches Bash()', 'allow run: npm test …'])
    expect(groupsOf([{ list: 'deny', rule: 'Write(*)' }, { list: 'allow', rule: 'Write' }])).toEqual(['deny use: whatever matches Write(*)', 'allow use: the Write tool'])
    expect(groupsOf([{ list: 'ask', rule: 'NotebookEdit(*)' }, { list: 'allow', rule: 'NotebookEdit' }])).toEqual(['ask use: whatever matches NotebookEdit(*)', 'allow use: the NotebookEdit tool'])
    // No row says "any command at all" unless it also beats every command rule under it.
    for (const rule of ['Bash', 'Bash(*)']) expect(groupsOf([{ list: 'deny', rule }, { list: 'allow', rule: 'Bash(ls)' }])).toEqual(['deny run: any command at all', 'allow no effect: Bash(ls)'])
    // The same text is still the same rule, whatever it matches.
    expect(groupsOf([{ list: 'deny', rule: 'Bash(:*)' }, { list: 'allow', rule: 'Bash(:*)' }])[1]).toBe('allow no effect: Bash(:*)')
    // Two such patterns that are written differently are not said to hold one another.
    expect(groupsOf([{ list: 'deny', rule: 'Bash(:*)' }, { list: 'allow', rule: 'Bash()' }])).toEqual(['deny run: commands matching :*', 'allow use: whatever matches Bash()'])
    // Such a pattern is not ranked as the widest rule either.
    expect(groupEffects(['Bash(git push *)', 'Bash(:*)', 'Bash(* *)', 'Bash'].map(rule => ({ list: 'deny' as const, rule })))[0]?.targets[0]).toBe('any command at all')
  })

  test('a "!" path in a blocking or ask-first list is an exception, not something refused', () => {
    const e = explainRule('Read(!sample.env)', 'project', 'deny')
    expect(e.carve).toBe('takes the paths it matches back out of the relative path rules listed before it in the same file')
    expect(e.target).toBe('Read(!sample.env)')
    expect(explainRule('Edit(!sample.env)', 'project', 'ask').carve).toBeDefined()
    // Nothing is said of one in an allow list, or on a tool that has no path rules.
    expect(explainRule('Read(!sample.env)', 'project', 'allow').carve).toBeUndefined()
    expect(say('Read(!sample.env)', 'project', 'allow')).toBe('use whatever matches Read(!sample.env)')
    expect(explainRule('Bash(!x)', 'project', 'deny').carve).toBeUndefined()

    const rules = [
      { list: 'deny' as const, rule: 'Edit(*.env)', source: 'project' as const },
      { list: 'deny' as const, rule: 'Edit(!sample.env)', source: 'project' as const },
      { list: 'allow' as const, rule: 'Edit(*.env)', source: 'project' as const },
    ]
    const groups = groupEffects(rules)
    // The exception has a row of its own, is still counted in its list, and the allow it reopens is live.
    expect(groups.map(g => `${g.list} ${g.verb} ${g.count}: ${g.targets.join(' · ')}`)).toEqual(['deny edit 1: any file matching *.env in this project', 'deny exception 1: Edit(!sample.env)', 'allow edit 1: any file matching *.env in this project'])
    expect(groups[1]?.carve).toBe(true)
    expect(groups[1]?.whys).toEqual(['takes the paths it matches back out of the relative path rules listed before it in the same file'])
    expect(groups.some(g => g.targets.some(t => /named !sample/.test(t)))).toBe(false)
    // Listed before the rule, in another file, or against a path that names the disk, it takes nothing out: the allow is beaten.
    expect(groupsOf([rules[1]!, rules[0]!, rules[2]!]).at(-1)).toBe('allow no effect: Edit(*.env)')
    expect(groupsOf([rules[0]!, { ...rules[1]!, source: 'local' }, rules[2]!]).at(-1)).toBe('allow no effect: Edit(*.env)')
    expect(groupsOf([{ list: 'deny', rule: 'Read(~/notes/**)', source: 'user' }, { list: 'deny', rule: 'Read(!~/notes/public/**)', source: 'user' }, { list: 'allow', rule: 'Read(~/notes/**)', source: 'user' }]).at(-1)).toBe('allow no effect: Read(~/notes/**)')
    // An exception in the ask-first list stays an exception when a blocking rule takes in the whole tool: it is never called beaten.
    expect(groupsOf([{ list: 'deny', rule: 'Read' }, { list: 'ask', rule: 'Read(notes/**)' }, { list: 'ask', rule: 'Read(!notes/public/**)' }])).toEqual(['deny read: any file', 'ask exception: Read(!notes/public/**)', 'ask no effect: Read(notes/**)'])
    // A "!" cannot reopen a file inside a folder that is blocked as a whole: the allow for that folder is still beaten.
    const folder = (deny: string, carve: string) => groupsOf([{ list: 'deny', rule: deny, source: 'project' }, { list: 'deny', rule: carve, source: 'project' }, { list: 'allow', rule: deny, source: 'project' }]).at(-1)
    expect(folder('Read(build/)', 'Read(!build/keep.txt)')).toBe('allow no effect: Read(build/)')
    expect(folder('Read(./build/)', 'Read(!./build/sub/**)')).toBe('allow no effect: Read(./build/)')
    // Naming the folder itself, a pattern that could match it, or a folder that is not named whole: nothing is claimed.
    expect(folder('Read(build/)', 'Read(!build/)')).toBe('allow read: build/ in this project')
    expect(folder('Read(build/)', 'Read(!b*)')).toBe('allow read: build/ in this project')
    expect(folder('Read(build/)', 'Read(!builder/keep.txt)')).toBe('allow read: build/ in this project')
    expect(folder('Read(build/**)', 'Read(!build/keep.txt)')).toBe('allow read: anything under build in this project')
    // The whole tool is not a path rule, so an exception does not reopen anything under it.
    expect(groupsOf([{ list: 'deny', rule: 'Read' }, { list: 'deny', rule: 'Read(!sample.env)' }, { list: 'allow', rule: 'Read(sample.env)' }]).at(-1)).toBe('allow no effect: Read(sample.env)')
  })

  test('blocked is read before ask first, and ask first before allowed', () => {
    // An ask-first rule that a blocking rule always matches too never asks.
    const groups = groupEffects([{ list: 'deny', rule: 'Bash' }, { list: 'ask', rule: 'Bash(git push *)' }, { list: 'ask', rule: 'Read(docs/**)' }])
    expect(groups.map(g => `${g.list} ${g.verb}: ${g.targets.join(' · ')}`)).toEqual(['deny run: any command at all', 'ask read: anything under docs in this project', 'ask no effect: Bash(git push *)'])
    expect(groups[2]?.whys).toEqual(['a blocking rule also matches, and blocking wins'])
    // With a block and an ask both matching, the reason is the block, whichever is written first.
    const both = groupEffects([{ list: 'ask', rule: 'Bash(git *)' }, { list: 'deny', rule: 'Bash(git push *)' }, { list: 'allow', rule: 'Bash(git push origin)' }])
    expect(both.find(g => g.list === 'allow')?.whys).toEqual(['a blocking rule also matches, and blocking wins'])
    // An Edit rule takes in every tool that edits files; a Read rule is not said to take in Grep or Glob.
    expect(groupsOf([{ list: 'deny', rule: 'Edit' }, { list: 'allow', rule: 'Write' }, { list: 'allow', rule: 'NotebookEdit(*)' }, { list: 'allow', rule: 'Read' }])).toEqual(['deny edit: any file', 'allow read: any file', 'allow no effect: Write · NotebookEdit(*)'])
    expect(groupsOf([{ list: 'deny', rule: 'Read' }, { list: 'allow', rule: 'Grep' }])[1]).toBe('allow use: the Grep tool')
  })

  test('the rule that takes in the most comes first, whatever kind it is', () => {
    const first = (rules: string[]) => firstFew(groupEffects(rules.map(rule => ({ list: 'allow' as const, rule })))[0]!.targets, 4)
    expect(first(['mcp__github__create_issue', 'mcp__github__list_issues', 'mcp__github__get_issue', 'mcp__github__search_code', 'mcp__github'])).toMatch(/^any tool from the github server · /)
    expect(first(['mcp__a__one', 'mcp__a__two', 'mcp__a__three', 'mcp__a__four', 'mcp__b__*'])).toMatch(/^any tool from the b server · /)
    expect(first(['Monitor', 'CronCreate', 'TaskStop', 'EnterWorktree', '*'])).toMatch(/^any tool at all · /)
    expect(first(['Read(.env)', 'Read(a/.env)', 'Read(b/.env)', 'Read(c/.env)', 'Read(//**)', 'Read(~/**)'])).toMatch(/^anything on this computer · anything in your home folder · /)
    expect(first(['Edit(a.txt)', 'Edit(b.txt)', 'Edit(c.txt)', 'Edit(d.txt)', 'Edit(*)', 'Edit(//**)'])).toMatch(/^anything on this computer · anything in this project · /)
    // "~" is your home folder only alone or before a slash: "~*" is a file name, and ranks below the whole project.
    expect(first(['Read(~*)', 'Read(~**)', 'Read(~*/*)', 'Read(~**/*)', 'Read(*)'])).toMatch(/^anything in this project · any file matching ~\* in this project · /)
    expect(first(['Read(a)', 'Read(b)', 'Read(c)', 'Read(d)', 'Read(~)'])).toMatch(/^anything in your home folder · /)
    // The whole project comes before narrower rules, however risky those are.
    expect(first(['Edit(.claude/**)', 'Edit(.git/**)', 'Edit(~/.zshrc)', 'Edit(.husky/**)', 'Edit(*)'])).toMatch(/^anything in this project · /)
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
    expect(explainHook({ event: 'SessionStart', matcher: 'clear|fork' })).toBe('Runs when a session starts (only after /clear or a forked session). What it prints goes to Claude')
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
