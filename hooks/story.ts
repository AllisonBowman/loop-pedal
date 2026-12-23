// The story of this session: what Claude Code did with each message, in sentences.
// Pure: everything it says comes from the calls the pane recorded and the settings files it read.
// It says only what those records hold. Where a call's record names no rule, script or setting,
// it says so, and does not guess which one decided.

import { SOURCE_LABEL, redact } from './engine'
import type { ActivityRow, SnapshotLayer, TurnRow } from '../types'

type List = 'allow' | 'ask' | 'deny'

/** What Claude asked to do, as a verb phrase: "run git status". */
export function askedTo(tool: string, subject: string): string {
  const s = subject.trim()
  const what = s ? ` ${s}` : ''
  switch (tool) {
    case 'Bash': return `run${what}`
    case 'Edit': case 'MultiEdit': case 'NotebookEdit': return `edit${what}`
    case 'Write': return `write${what}`
    case 'Read': return `read${what}`
    case 'Grep': case 'Glob': return `search for${what}`
    case 'WebFetch': return `fetch${what}`
    case 'WebSearch': return `search the web for${what}`
    case 'Task': case 'Agent': return `start a helper agent${s ? `: ${s}` : ''}`
    default: return `use ${tool}${s ? ` on ${s}` : ''}`
  }
}

/**
 * Which settings file holds `rule` in `list`, by the same exact text, as the pane last read the files.
 * Several files can hold the same rule; the first, highest one is named. None, when no file has it as written.
 */
export function ruleHome(rule: string, list: List, layers: readonly SnapshotLayer[]): string | undefined {
  for (const l of layers) {
    const perms = (l.settings as { permissions?: Record<string, unknown> }).permissions
    const rules = perms && Array.isArray(perms[list]) ? (perms[list] as unknown[]) : []
    if (rules.includes(rule)) return SOURCE_LABEL[l.source].split(' (')[0]
  }
  return undefined
}

const RULE_WORD: Record<List, string> = { allow: 'allow rule', ask: 'ask-first rule', deny: 'block rule' }

/** Who decided, as the record names it: a script, a rule (and its file), a setting, the reason given, or none named. */
export function decidedSentence(r: ActivityRow, layers: readonly SnapshotLayer[]): string {
  const did = r.decision === 'allow' ? 'let it run without asking you' : r.decision === 'ask' ? 'made Claude ask you first' : 'blocked it'
  if (r.hook) return `A script (hook) ${did}: ${r.hook}.`
  if (r.rule) {
    const home = ruleHome(r.rule, r.decision, layers)
    return `The ${RULE_WORD[r.decision]} ${r.rule}${home ? ` (in ${home})` : ''} ${did}.`
  }
  if (r.setting) return `The setting ${r.setting} ${did}.`
  if (r.reason) return `${r.decision === 'allow' ? 'Let through without asking' : r.decision === 'ask' ? 'Claude asked you first' : 'Blocked'}: ${r.reason}.`
  if (r.decision === 'ask') return 'No rule let it through, so Claude asked you first.'
  if (r.decision === 'deny') return 'It was blocked; the record names no rule or script.'
  return 'No rule or script named it, so the permission mode let it run without asking.'
}

/** What became of the call. */
export function resultSentence(r: ActivityRow): string {
  if (r.decision === 'deny') return "It didn't run."
  if (r.decision === 'ask') {
    if (r.outcome === 'refused') return r.stopped ? 'You said yes, then it came back refused.' : "You said no, so it didn't run."
    if (r.outcome === 'ran') return r.stopped ? 'You said yes, then it came back refused.' : 'You said yes, and it ran.'
    return 'Waiting for your answer.'
  }
  // As History counts it: a call let through ran, unless it came back refused.
  return r.stopped ? 'It was let through, then came back refused.' : 'It ran.'
}

export type StoryCall = { row: ActivityRow; asked: string; decided: string; result: string }
export type StoryTurn = { turn: TurnRow; calls: StoryCall[]; isLast: boolean }

/**
 * Each message and the calls that followed it, oldest first. A call belongs to the message it was recorded
 * under; a call recorded without one belongs to the latest message sent at or before it. Calls recorded before the first message the pane saw are left out: there is no
 * message to tell them under.
 */
export function storyOf(turns: readonly TurnRow[], acts: readonly ActivityRow[], layers: readonly SnapshotLayer[]): StoryTurn[] {
  const sorted = [...turns].sort((a, b) => a.at - b.at)
  return sorted.map((turn, i) => {
    const end = sorted[i + 1]?.at ?? Infinity
    const calls = acts
      .filter(r => (r.turn ? r.turn === turn.id : r.at >= turn.at && r.at < end))
      .map(row => ({ row, asked: `Claude asked to ${askedTo(row.tool, row.subject)}.`, decided: decidedSentence(row, layers), result: resultSentence(row) }))
    return { turn, calls, isLast: i === sorted.length - 1 }
  })
}

/** A message as the story keeps and shows it: token-shaped strings removed (before the cut, so none is left in part), one line, at most `max` characters. */
export function messageLine(text: string, max = 120): string {
  const one = redact(text).replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

/** "3 tool calls: 2 ran without asking, 1 asked you" for an earlier message. */
export function turnSummary(calls: readonly StoryCall[]): string {
  if (!calls.length) return 'Claude answered without using a tool.'
  const n = { allow: 0, ask: 0, deny: 0 }
  for (const c of calls) n[c.row.decision] += 1
  const parts = [
    n.allow ? `${n.allow} without asking` : '',
    n.ask ? `${n.ask} asked you` : '',
    n.deny ? `${n.deny} blocked` : '',
  ].filter(Boolean)
  return `${calls.length} tool call${calls.length === 1 ? '' : 's'}: ${parts.join(', ')}.`
}
