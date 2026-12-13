// What a rule or a script actually causes, in plain words. Pure logic, no I/O.
//
// A count ("4 blocked") says how many; this says what happens because of
// them: which kind of action, on what, and why it matters.
//
// The phrases quote the person's own rules, so they are for Text only. They
// never go into a drawing.

import { classifyRule, parseRule } from './engine'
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
}

const VERB: Record<ActClass, string> = { look: 'read', change: 'edit', run: 'run', reach: 'fetch', delegate: 'start', connect: 'use', organise: 'use', other: 'use' }

/** A path pattern, said the way a person would. */
export function pathWords(spec: string | undefined): string {
  const s = (spec ?? '').trim()
  if (s === '' || s === '*' || s === '**' || s === '**/*') return 'any file'
  let m = /^\*\*\/([^*/]+)$/.exec(s)
  if (m) return `any file named ${m[1]}`
  m = /^\*\*\/([^/]*\*[^/]*)$/.exec(s)
  if (m) return `any file matching ${m[1]}`
  m = /^(.*?)\/\*\*(?:\/\*)?$/.exec(s)
  if (m) {
    const dir = m[1]!
    if (dir === '~') return 'anything in your home folder'
    if (dir === '/' || dir === '') return 'anything on this computer'
    if (dir === '.') return 'anything in this project'
    return `anything under ${dir.replace(/^\.\//, '')}${dir.startsWith('./') ? ' in this project' : ''}`
  }
  if (s.includes('*')) return `files matching ${s}`
  return s.startsWith('./') ? `${s.slice(2)} in this project` : s
}

/** A Bash rule's pattern, said the way a person would. */
function commandWords(spec: string | undefined): string {
  const s = (spec ?? '').trim()
  if (s === '' || /^[\s*:]*$/.test(s)) return 'any command at all'
  const head = s.replace(/(\s\*|:\*|\*)$/, '').trim()
  if (head.includes('*')) return `commands matching ${s}`
  return head === s ? s : `${head} …`
}

/** Reasons that only repeat the target, or say nothing a person can use. */
const BORING_WHY = /^(any |a family|read-only$|unparsed|matches every|fetch any|read any|edit files anywhere)|not recognised/

/** One rule, in plain words. Never throws: a rule it can't read is described as itself. */
export function explainRule(rule: string): RuleEffect {
  const p = parseRule(rule)
  if (!p) return { act: 'other', verb: 'use', target: `whatever matches ${rule.trim()}`, why: '' }
  const cls = classifyRule(rule)
  const why = BORING_WHY.test(cls.why) ? '' : cls.why
  if (p.tool === '*') return { act: 'other', verb: 'use', target: 'any tool at all', why: '' }
  const act = actClassOf(p.tool)
  if (p.tool === 'Bash' || p.tool === 'PowerShell') return { act, verb: 'run', target: commandWords(p.content), why }
  if (p.tool === 'Glob' || p.tool === 'Grep') return { act, verb: 'search', target: pathWords(p.content), why }
  if (act === 'look' || act === 'change') return { act, verb: p.tool === 'Write' ? 'write' : VERB[act], target: pathWords(p.content), why }
  if (p.tool === 'WebFetch') {
    const domain = /^domain:(.+)$/.exec(p.content?.trim() ?? '')
    return { act, verb: 'fetch', target: domain ? `pages from ${domain[1]}` : p.content ? `pages matching ${p.content}` : 'any web page', why }
  }
  if (p.tool === 'WebSearch') return { act, verb: 'search', target: 'the web', why }
  if (act === 'connect') {
    const [, server = '', ...tool] = p.tool.split('__')
    return { act, verb: 'use', target: tool.length ? `${tool.join('__')} from the ${server} server` : `any tool from the ${server} server`, why }
  }
  if (act === 'delegate') return { act, verb: 'start', target: p.content ? `the ${p.content} helper agent` : 'any helper agent', why }
  return { act, verb: 'use', target: p.content ? `${p.tool} for ${p.content}` : `the ${p.tool} tool`, why }
}

/** What one list does to one kind of action: the targets it names, and why they matter. */
export type EffectGroup = { list: ListName; act: ActClass; verb: string; targets: string[]; whys: string[]; count: number }

/** The outcome of each list, as the start of a sentence about Claude. */
export const LIST_OUTCOME: Record<ListName, string> = { deny: 'Claude can never', ask: 'Claude asks you before it can', allow: 'Claude can freely' }

const ACT_ORDER: readonly ActClass[] = ['look', 'change', 'run', 'reach', 'delegate', 'connect', 'organise', 'other']

/**
 * Rules grouped by what they cause: for each list (blocked, ask first,
 * allowed), one group per kind of action, with the things it names.
 */
export function groupEffects(rules: readonly { list: ListName; rule: string }[]): EffectGroup[] {
  const groups = new Map<string, EffectGroup>()
  for (const { list, rule } of rules) {
    const e = explainRule(rule)
    const key = `${list}|${e.act}|${e.verb}`
    const g = groups.get(key) ?? { list, act: e.act, verb: e.verb, targets: [], whys: [], count: 0 }
    g.count += 1
    if (!g.targets.includes(e.target)) g.targets.push(e.target)
    if (e.why && !g.whys.includes(e.why)) g.whys.push(e.why)
    groups.set(key, g)
  }
  const listOrder: readonly ListName[] = ['deny', 'ask', 'allow']
  return [...groups.values()].sort((a, b) => listOrder.indexOf(a.list) - listOrder.indexOf(b.list) || ACT_ORDER.indexOf(a.act) - ACT_ORDER.indexOf(b.act))
}

/** "a · b · c · +4 more": the first few of a list, and how many were left off. */
export function firstFew(items: readonly string[], max: number): string {
  if (items.length <= max) return items.join(' · ')
  return `${items.slice(0, max).join(' · ')} · +${items.length - max} more`
}

/** Tool names in a hook matcher, said plainly: "Bash" → "a command (Bash)". */
function matcherWords(matcher: string): string {
  const m = matcher.trim()
  if (m === '' || m === '*' || m === '.*') return 'any tool'
  if (/^[A-Za-z0-9_|]+$/.test(m)) {
    const tools = m.split('|').filter(Boolean)
    if (tools.length === 1 && tools[0] === 'Bash') return 'a command (Bash)'
    if (tools.every(t => actClassOf(t) === 'change')) return 'a file edit'
    if (tools.every(t => actClassOf(t) === 'look')) return 'a file read'
    return tools.join(' or ')
  }
  return `a tool matching ${m}`
}

/** What a script set on an event does, as one plain sentence. */
export function explainHook(h: { event: string; matcher: string; isNote?: boolean; isPedal?: boolean }): string {
  const what = matcherWords(h.matcher)
  if (h.event === 'PreToolUse') return `Runs before ${what}, and can stop it`
  if (h.event === 'PermissionRequest') return `Runs when Claude asks permission for ${what}, and can answer for you`
  if (h.event === 'PostToolUse') return `Runs after ${what}, and can tell Claude what it found`
  if (h.event === 'PostToolUseFailure') return `Runs after ${what} fails`
  if (h.event === 'UserPromptSubmit') return h.isNote ? 'Adds a note to every message you send' : 'Runs on every message you send, and can refuse it'
  if (h.event === 'SessionStart') return h.isNote ? 'Gives Claude a note when a session starts' : 'Runs when a session starts'
  if (h.event === 'Stop') return h.isPedal ? "Runs when Claude finishes. It can't send Claude back" : 'Runs when Claude finishes, and can send it back to work'
  if (h.event === 'SubagentStop') return 'Runs when a helper agent finishes'
  if (h.event === 'SessionEnd') return 'Runs when a session ends'
  if (h.event === 'PreCompact') return 'Runs before the conversation is shortened'
  if (h.event === 'Notification') return 'Runs when Claude sends a notification'
  return `Runs on ${h.event}`
}
