// What a rule or a script actually causes, in plain words. Pure logic, no I/O.
//
// A count ("4 blocked") says how many; this says what happens because of
// them: which kind of action, on what, and why it matters.
//
// Every sentence has to be true of Claude Code as its permissions and hooks
// pages describe it:
// - A rule is about what it matches, so the words are "if Claude tries to",
//   never "Claude can never". A command rule matches the command as written.
// - A rule Claude Code never applies is called out as having no effect, and
//   still counted, so the totals match the counts shown everywhere else. So is
//   a rule that a stricter list always matches first.
// - A path starting with one / is anchored at the settings file that holds
//   the rule, not at the disk; a path with no prefix is anchored at the
//   folder the session runs in.
// - Where those pages do not say what a pattern matches, the rule is shown as
//   written and is never said to beat another rule.
//
// The phrases quote the person's own rules, so they are for Text only. They
// never go into a drawing.

import { RISK_ORDER, classifyRule, isEveryCommand, parseRule, sameTextBeats } from './engine'
import type { PlacedRule, Source } from './engine'
import { actClassOf } from './ontology'
import type { ActClass } from './ontology'

export type ListName = 'allow' | 'ask' | 'deny'

export type RuleEffect = {
  /** The kind of action the rule is about. */
  act: ActClass
  /** What Claude would be doing, as a verb: read, edit, run… */
  verb: string
  /** What it is done to, in plain words. */
  target: string
  /** Why that matters, when the classifier has something short to say. */
  why: string
  /** Set when Claude Code never applies the rule: the reason. */
  dead?: string
  /** Set when the rule is an exception to other rules and decides nothing itself: what it does. */
  carve?: string
}

const HERE = 'in this project'

/** Where a path with one leading slash starts: at the settings file that holds the rule. */
function anchorWords(source: Source | undefined): string {
  if (source === 'user') return 'in your ~/.claude folder'
  if (source === 'policy' || source === 'flag') return 'beside its settings file'
  return HERE
}

/** A pattern the pages give no reading for, shown exactly as written. */
const asWritten = (rule: string): string => `whatever matches ${rule.trim()}`

/**
 * A path pattern, said the way a person would. `source` is the settings file
 * the rule is in, which decides where a single leading slash starts.
 */
export function pathWords(spec: string | undefined, source?: Source): string {
  const s = (spec ?? '').trim()
  if (s === '') return 'any file'
  // Claude Code's pages do not say what ".." does in a pattern, so no folder is named for it.
  if (/(^|\/)\.\.(\/|$)/.test(s)) return `paths matching ${s}`
  // Which folder the pattern starts from. //x is the disk, ~/x your home
  // folder, /x the settings file's folder, and x or ./x the session's folder.
  let rest: string
  let where = HERE
  let prefix = ''
  // A name with no folder and no prefix is matched like a .gitignore line: at any depth.
  let isBare = false
  if (s.startsWith('//')) {
    rest = s.slice(2)
    where = 'on this computer'
    prefix = '/'
  } else if (s === '~' || s.startsWith('~/')) {
    rest = s.slice(2)
    where = 'in your home folder'
    prefix = '~/'
  } else if (s.startsWith('/')) {
    rest = s.slice(1)
    where = anchorWords(source)
  } else {
    rest = s.replace(/^\.\//, '')
    isBare = rest === s && !s.includes('/')
  }
  // A path that says where it is (disk or home) is shown as written; the others say where they start.
  const placed = prefix !== ''
  if (rest === '' || rest === '.' || rest === '*' || rest === '**' || rest === '**/*') return `anything ${where}`
  if (isBare) return rest.includes('*') ? `any file matching ${rest} ${where}` : `any file named ${rest} ${where}`
  let m = /^\*\*\/([^*/]+)$/.exec(rest)
  if (m) return `any file named ${m[1]} ${where}`
  m = /^\*\*\/([^/]*\*[^/]*)$/.exec(rest)
  if (m) return `any file matching ${m[1]} ${where}`
  m = /^(.+?)\/\*\*(?:\/\*)?$/.exec(rest)
  if (m) return placed ? `anything under ${prefix}${m[1]}` : `anything under ${m[1]} ${where}`
  if (rest.includes('*')) return placed ? `files matching ${prefix}${rest}` : `files matching ${rest} ${where}`
  return placed ? `${prefix}${rest}` : `${rest} ${where}`
}

/** A Bash rule's pattern, split into what comes before a trailing wildcard and how the wildcard is written. */
function trailing(spec: string): { head: string; star: string } | null {
  const m = /^(.*?)(\s\*|:\*|\*)$/s.exec(spec)
  return m ? { head: m[1]!.trim(), star: m[2]! } : null
}

/**
 * Whether a command rule matches every command. Claude Code's pages say so of
 * the bare tool name and of "*" alone, and of no other pattern: "* *" needs a
 * space in the command, and ":*" is not given a meaning by itself.
 */

/** A Bash rule's pattern, said the way a person would. `spec` is never empty here. */
function commandWords(spec: string | undefined): string {
  if (isEveryCommand(spec)) return 'any command at all'
  const s = (spec ?? '').trim()
  const t = trailing(s)
  // One wildcard, at the end, after a word: a family of commands. Any other use of "*" is shown as written.
  if (!t || t.head === '' || t.head.includes('*')) return s.includes('*') ? `commands matching ${s}` : s
  // "ls *" and "ls:*" stop at the end of the word. "ls*" does not, so it takes in lsof too.
  return t.star === '*' ? `commands starting with ${t.head}` : `${t.head} …`
}

/** Tools whose path rules Claude Code reads only when written as Edit(…) or Read(…). */
const PATH_AS_EDIT = new Set(['Write', 'NotebookEdit', 'MultiEdit'])
const PATH_AS_READ = new Set(['Grep', 'Glob'])

/** Why Claude Code never applies this rule, or '' when it does. */
function deadReason(tool: string, content: string | undefined): string {
  if (content === undefined) return ''
  if (tool.startsWith('mcp__')) return 'Claude Code skips an MCP rule that has brackets'
  if (/^(command|file_path|path|url|notebook_path):/.test(content.trim())) return "Claude Code ignores a rule on a tool's own field, such as command: or path:"
  if (content.trim() === '*') return ''
  if (PATH_AS_EDIT.has(tool)) return `a path rule counts only when written as Edit(…), not ${tool}(…)`
  if (PATH_AS_READ.has(tool)) return `a path rule counts only when written as Read(…), not ${tool}(…)`
  return ''
}

/** What a deny or ask path starting with "!" does, as Claude Code's permissions page puts it. */
const CARVE = 'takes the paths it matches back out of the relative path rules listed before it in the same file'

/** Reasons that only repeat the target, or say nothing a person can use. */
const BORING_WHY = /^(any shell command at all$|a pattern of wildcards or empty brackets alone|a family|read-only$|unparsed|matches every|fetch any)|: a whole tool family|not recognised/

/**
 * One rule, in plain words. Never throws: a rule it can't read is described
 * as itself. `source` is the settings file the rule is in, `list` the list
 * it is in: a few phrases are true of an allow rule only.
 */
export function explainRule(rule: string, source?: Source, list?: ListName): RuleEffect {
  const p = parseRule(rule)
  if (!p) return { act: 'other', verb: 'use', target: `whatever matches ${rule.trim()}`, why: '' }
  if (p.tool === '*') return { act: 'other', verb: 'use', target: 'any tool at all', why: '' }
  const act = actClassOf(p.tool)
  const dead = deadReason(p.tool, p.content)
  if (dead) return { act, verb: 'use', target: rule.trim(), why: '', dead }
  // Empty brackets are given no meaning on Claude Code's pages, on any tool: not the whole tool, and not nothing.
  if (p.content !== undefined && p.content.trim() === '') return { act, verb: 'use', target: asWritten(rule), why: '' }
  const cls = classifyRule(rule)
  const why = BORING_WHY.test(cls.why) ? '' : cls.why
  if (p.tool === 'Bash' || p.tool === 'PowerShell') return { act, verb: 'run', target: commandWords(p.content), why }
  // File rules are read from Read(…) and Edit(…) alone. An Edit rule covers every tool that edits files.
  if (p.tool === 'Read' || p.tool === 'Edit') {
    if (p.content?.trim().startsWith('!')) {
      // In a blocking or ask-first list a leading "!" is an exception to the rules before it. The pages say nothing of one in an allow list.
      if (list === 'deny' || list === 'ask') return { act, verb: 'use', target: rule.trim(), why: '', carve: CARVE }
      return { act, verb: 'use', target: asWritten(rule), why: '' }
    }
    return { act, verb: p.tool === 'Read' ? 'read' : 'edit', target: pathWords(p.content, source), why }
  }
  if (p.tool === 'WebFetch') {
    const domain = /^domain:(.+)$/.exec(p.content?.trim() ?? '')
    return { act, verb: 'fetch', target: domain ? `pages from ${domain[1]}` : p.content ? `pages matching ${p.content}` : 'any web page', why }
  }
  if (p.tool === 'WebSearch') return { act, verb: 'search', target: 'the web', why }
  if (act === 'connect') {
    const [, server = '', ...tool] = p.tool.split('__')
    const name = tool.join('__')
    return { act, verb: 'use', target: name && name !== '*' ? `${name} from the ${server} server` : `any tool from the ${server} server`, why }
  }
  if (p.tool === 'Agent' || p.tool === 'Task') return { act, verb: 'start', target: p.content ? `the ${p.content} helper agent` : 'any helper agent', why }
  // Any other tool: the rule is about that one tool, whatever kind of action it takes.
  if (PATH_AS_EDIT.has(p.tool) || PATH_AS_READ.has(p.tool)) {
    if (p.content === undefined) return { act, verb: 'use', target: `the ${p.tool} tool`, why }
    // Tool(*): Claude Code's pages give it a reading for an allow rule on Write or NotebookEdit
    // ("only in the working directories") and for nothing else, so anywhere else it is shown as written.
    const inProject = list === 'allow' && (p.tool === 'Write' || p.tool === 'NotebookEdit')
    return { act, verb: 'use', target: inProject ? `the ${p.tool} tool ${HERE}` : asWritten(rule), why: inProject ? why : '' }
  }
  return { act, verb: 'use', target: p.content ? `${p.tool} for ${p.content}` : `the ${p.tool} tool`, why }
}

/** What one list does to one kind of action: the targets it names, and why they matter. */
export type EffectGroup = {
  list: ListName
  act: ActClass
  verb: string
  targets: string[]
  whys: string[]
  /** How many rules are in the group. */
  count: number
  /** What blocking or ask-first rules of this kind do not cover: a whole sentence, the same for every group it applies to. */
  caveat?: string
  /** The rules in this group have no effect: `targets` are the rules as written, `whys` the reasons. */
  dead?: boolean
  /** The rules in this group are exceptions to the rules before them: `targets` are the rules as written, `whys` what they do. */
  carve?: boolean
}

/**
 * The outcome of each list, as the start of a sentence. Each is about a call
 * that matches, because that is all a rule decides.
 */
export const LIST_OUTCOME: Record<ListName, string> = {
  deny: 'Refused if Claude tries to',
  ask: "You're asked if Claude tries to",
  allow: 'Not asked if Claude tries to',
}

// Each is a whole sentence about a kind of rule, so the pane can say it once for a block of rules.
/** A command rule is not a wall: Claude Code's own pages say it "isn't a security boundary". */
const CAVEAT_RUN = 'A command rule matches the command as written: the same act written another way gets through.'
/** File rules reach the file tools and the shell commands Claude Code recognises, not every program. */
const CAVEAT_FILE = 'Some shell commands can still reach files these rules cover.'

const ACT_ORDER: readonly ActClass[] = ['look', 'change', 'run', 'reach', 'delegate', 'connect', 'organise', 'other']

const flat = (rule: string): string => rule.trim().replace(/\s+/g, ' ')

/**
 * Whether a stricter rule matches every call a looser rule would decide, so
 * the looser one never decides anything. Only the cases that are certain: the
 * same rule, the whole tool, or a command family that holds it. `rules` is
 * every rule, in the order the files list them.
 */
function covers(strict: PlacedRule, loose: PlacedRule, rules: readonly PlacedRule[]): boolean {
  if (flat(strict.rule) === flat(loose.rule)) return sameTextBeats(strict, loose, rules)
  const a = parseRule(strict.rule)
  const b = parseRule(loose.rule)
  if (!a || !b || deadReason(a.tool, a.content)) return false
  if (a.tool === '*' && a.content === undefined) return true
  // An Edit rule applies to every built-in tool that edits files.
  if (a.tool === 'Edit' && a.content === undefined && PATH_AS_EDIT.has(b.tool)) return true
  if (a.tool !== b.tool) return false
  if (a.content === undefined) return true
  if ((a.tool !== 'Bash' && a.tool !== 'PowerShell') || b.content === undefined) return false
  if (isEveryCommand(a.content)) return true
  const t = trailing(a.content.trim())
  if (!t || t.head === '' || t.head.includes('*')) return false
  const bc = b.content.trim()
  // "ls*" takes in every command that starts with those letters. "ls *" and "ls:*"
  // stop at the end of the word, so they hold "ls", "ls …" and the other spelling of themselves, and nothing else.
  return t.star === '*' ? bc.startsWith(t.head) : bc === t.head || bc.startsWith(`${t.head} `) || bc === `${t.head}:*`
}

/**
 * How much a rule takes in, smallest number first: every tool, then a whole
 * tool or a whole MCP server, then the whole disk or home folder, then a whole
 * project, then the rest by what the classifier makes of them.
 */
function breadth(rule: string): number {
  const p = parseRule(rule)
  if (!p) return 0
  if (p.tool === '*') return -1
  const byRisk = 5 - RISK_ORDER[classifyRule(rule).risk]
  if (p.tool.startsWith('mcp__')) {
    const name = p.tool.split('__').slice(2).join('__')
    return name === '' || name === '*' ? 0 : byRisk
  }
  if (p.content === undefined) return 0
  // Empty brackets are shown as written, so they are not ranked as the whole tool or the whole project.
  if (p.content.trim() === '') return byRisk
  if (p.tool === 'Read' || p.tool === 'Edit') {
    const c = p.content.trim()
    // "~" is the home folder only alone or before a slash: "~*" is a file name.
    if (/^(\/\/|~(\/|$))(\*\*?(\/\*)?)?$/.test(c)) return 0.5
    if (/^(\.?\/)?(\*\*?(\/\*)?|\.)?$/.test(c)) return 0.75
    return byRisk
  }
  if (p.tool === 'Bash' || p.tool === 'PowerShell') return isEveryCommand(p.content) ? 0 : byRisk
  return byRisk
}

/**
 * Rules grouped by what they cause: for each list (blocked, ask first,
 * allowed), one group per kind of action, with the things it names, widest
 * first. Rules that have no effect get a group of their own in their list, and
 * so do exceptions, so a list's groups always add up to the number of rules in it.
 */
export function groupEffects(rules: readonly { list: ListName; rule: string; source?: Source }[]): EffectGroup[] {
  type Building = EffectGroup & { rank: number[] }
  const groups = new Map<string, Building>()
  const denies = rules.filter(r => r.list === 'deny')
  const asks = rules.filter(r => r.list === 'ask')
  for (const { list, rule, source } of rules) {
    const e = explainRule(rule, source, list)
    // Blocked is read first, then ask first, then allowed, and the first match
    // decides. So a rule that a stricter list always matches too decides nothing.
    const me = { rule, source, list }
    const beaten = e.dead || e.carve || list === 'deny' ? undefined : (denies.find(s => covers(s, me, rules)) ?? (list === 'allow' ? asks.find(s => covers(s, me, rules)) : undefined))
    const dead = e.dead ?? (beaten ? (beaten.list === 'deny' ? 'a blocking rule also matches, and blocking wins' : 'an ask-first rule also matches, and asking wins') : '')
    // Shown as written, apart from the rules that decide something: no effect, or an exception.
    const aside = dead ? 'dead' : e.carve ? 'carve' : ''
    const key = aside ? `${list}|${aside}` : `${list}|${e.act}|${e.verb}`
    const fresh: Building = aside === 'dead' ? { list, act: 'other', verb: 'no effect', targets: [], whys: [], count: 0, dead: true, rank: [] } : aside === 'carve' ? { list, act: 'other', verb: 'exception', targets: [], whys: [], count: 0, carve: true, rank: [] } : { list, act: e.act, verb: e.verb, targets: [], whys: [], count: 0, rank: [] }
    const g: Building = groups.get(key) ?? fresh
    g.count += 1
    const target = aside ? flat(rule) : e.target
    const why = dead || e.carve || e.why
    const at = g.targets.indexOf(target)
    // Rules shown as written keep the order they were written in.
    const wide = aside ? 0 : breadth(rule)
    if (at < 0) {
      g.targets.push(target)
      g.rank.push(wide)
    } else {
      g.rank[at] = Math.min(g.rank[at]!, wide)
    }
    if (why && !g.whys.includes(why)) g.whys.push(why)
    if (!aside && list !== 'allow') {
      if (e.verb === 'run') g.caveat = CAVEAT_RUN
      else if (e.verb === 'read' || e.verb === 'edit') g.caveat = CAVEAT_FILE
    }
    groups.set(key, g)
  }
  const listOrder: readonly ListName[] = ['deny', 'ask', 'allow']
  // Kinds of action first, then exceptions, then rules with no effect.
  const order = (g: EffectGroup) => (g.dead ? ACT_ORDER.length + 1 : g.carve ? ACT_ORDER.length : ACT_ORDER.indexOf(g.act))
  return [...groups.values()]
    .sort((a, b) => listOrder.indexOf(a.list) - listOrder.indexOf(b.list) || order(a) - order(b))
    .map(({ rank, ...g }) => {
      // Widest first, so a short row shows the rule that takes in the most.
      const sorted = g.targets.map((t, i) => ({ t, r: rank[i]!, i })).sort((x, y) => x.r - y.r || x.i - y.i)
      return { ...g, targets: sorted.map(x => x.t) }
    })
}

/** "a · b · c · +4 more": the first few of a list, and how many were left off. */
export function firstFew(items: readonly string[], max: number): string {
  if (items.length <= max) return items.join(' · ')
  return `${items.slice(0, max).join(' · ')} · +${items.length - max} more`
}

const EVERY_TOOL = (m: string): boolean => m === '' || m === '*' || m === '.*'

/** Tool names in a hook matcher, said plainly: "Bash" → "a command (Bash)". */
function matcherWords(matcher: string): string {
  const m = matcher.trim()
  if (EVERY_TOOL(m)) return 'any tool'
  if (/^[A-Za-z0-9_|]+$/.test(m)) {
    const tools = m.split('|').filter(Boolean)
    if (tools.length === 0) return 'any tool'
    if (tools.length === 1 && tools[0] === 'Bash') return 'a command (Bash)'
    // "A file edit" only when the matcher takes in both ways of changing a file, not one of them.
    if (tools.includes('Edit') && tools.includes('Write') && tools.every(t => actClassOf(t) === 'change')) return 'a file edit'
    return tools.join(' or ')
  }
  return `a tool matching ${m}`
}

/** How a session can start, as the SessionStart matcher names it. */
const START_WORD: Record<string, string> = {
  startup: 'a new session',
  resume: 'a resumed session',
  clear: 'after /clear',
  compact: 'after the conversation is shortened',
  fork: 'a forked session',
}

/** " (only a new session)" for a SessionStart matcher that narrows it; '' when it runs on every start. */
function startWords(matcher: string): string {
  const m = matcher.trim()
  if (EVERY_TOOL(m)) return ''
  const parts = m.split('|').filter(Boolean)
  if (parts.length && parts.every(x => Object.hasOwn(START_WORD, x))) return ` (only ${parts.map(x => START_WORD[x]).join(' or ')})`
  return ` (only for ${m})`
}

/**
 * What a script set on an event does, as one plain sentence.
 *
 * `isPedal`: Loop Pedal wrote it, so its exit code is folded to 0 or 1 and a
 * failure can't block or report anything. `never`: why it doesn't run at all.
 */
export function explainHook(h: { event: string; matcher: string; isNote?: boolean; isPedal?: boolean; never?: string }): string {
  if (h.never) return `Never runs: ${h.never}`
  const what = matcherWords(h.matcher)
  if (h.event === 'PreToolUse') return `Runs before ${what}. It can stop it, change it, or approve what no rule covers`
  if (h.event === 'PermissionRequest') return `Runs when Claude asks permission for ${what}, and can answer for you`
  if (h.event === 'PostToolUse') return h.isPedal ? `Runs after ${what}. A failure isn't reported to Claude` : `Runs after ${what}, and can tell Claude what it found`
  if (h.event === 'PostToolUseFailure') return `Runs after ${what} fails`
  if (h.event === 'UserPromptSubmit') {
    if (h.isNote) return 'Adds a note to every message you send'
    return h.isPedal ? "Runs on every message you send. What it prints goes to Claude; a failure can't refuse the message" : 'Runs on every message you send. It can add to it or refuse it'
  }
  if (h.event === 'SessionStart') return h.isNote ? `Gives Claude a note when a session starts${startWords(h.matcher)}` : `Runs when a session starts${startWords(h.matcher)}. What it prints goes to Claude`
  if (h.event === 'Stop') return h.isPedal ? "Runs when Claude finishes. A failure can't send Claude back" : 'Runs when Claude finishes, and can send it back to work'
  if (h.event === 'SubagentStop') return 'Runs when a helper agent finishes, and can send it back to work'
  if (h.event === 'SessionEnd') return 'Runs when a session ends'
  if (h.event === 'PreCompact') return 'Runs before the conversation is shortened'
  if (h.event === 'Notification') return 'Runs when Claude sends a notification'
  return `Runs on ${h.event}`
}
