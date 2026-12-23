// The ontology: what kind of thing Claude Code is doing at each step, in a
// handful of classes. Pure logic, no I/O.
//
// Two levels:
// - A step class names the kind of step in the loop (Prepare, Receive, Gate,
//   Act, Check, Hand back). Every beat of the loop is exactly one.
// - An act class names the kind of action a tool takes inside an Act step
//   (Look, Change, Run, Reach out, Delegate, Connect, Organise).
//
// Class names and definitions are fixed words, so they are safe to draw.
// Tool names come from the session and are only ever matched, never printed
// by this module.

export type StepClass = 'prepare' | 'receive' | 'gate' | 'act' | 'check' | 'handback'
export type StepBeat = 'start' | 'prompt' | 'before' | 'tool' | 'after' | 'finish'

export const STEP_CLASS: Record<StepBeat, StepClass> = {
  start: 'prepare',
  prompt: 'receive',
  before: 'gate',
  tool: 'act',
  after: 'check',
  finish: 'handback',
}

export const STEP_CLASSES: readonly StepClass[] = ['prepare', 'receive', 'gate', 'act', 'check', 'handback']

/** Each class: its name, what Claude Code is doing, and what a script (hook) set there can do. */
export const STEP_INFO: Record<StepClass, { name: string; does: string; scripts: string }> = {
  prepare: {
    name: 'Prepare',
    does: 'Claude Code loads your settings, memory and tools before any work starts.',
    scripts: 'A script here can add notes for Claude to read. It cannot block anything.',
  },
  receive: {
    name: 'Receive',
    does: 'Claude Code takes in your message and hands it to Claude.',
    scripts: 'A script here can add context to your message, or refuse the message.',
  },
  gate: {
    name: 'Gate',
    does: 'Claude Code decides whether the tool Claude asked for may run: stop it, ask you, or let it through.',
    scripts: 'A script here can stop the tool, change it, or approve what no rule covers. No other step can stop a tool.',
  },
  act: {
    name: 'Act',
    does: 'The tool itself runs: Claude reads, changes, runs or fetches something.',
    scripts: 'No scripts run here. The tool is the step.',
  },
  check: {
    name: 'Check',
    does: "Claude Code hands the tool's result back to Claude.",
    scripts: 'A script here can inspect what just happened and tell Claude. It cannot undo it.',
  },
  handback: {
    name: 'Hand back',
    does: 'Claude has no more tools to use, and the turn returns to you.',
    scripts: 'A script here runs a last check. It can send Claude back to keep working.',
  },
}

export type ActClass = 'look' | 'change' | 'run' | 'reach' | 'delegate' | 'connect' | 'organise' | 'other'

export const ACT_CLASSES: readonly ActClass[] = ['look', 'change', 'run', 'reach', 'delegate', 'connect', 'organise', 'other']

export const ACT_INFO: Record<ActClass, { name: string; does: string }> = {
  look: { name: 'Look', does: 'Reads or searches files. Changes nothing.' },
  change: { name: 'Change', does: 'Edits or writes a file.' },
  run: { name: 'Run', does: 'Runs a shell command, which can do anything the command can.' },
  reach: { name: 'Reach out', does: 'Fetches or searches the web.' },
  delegate: { name: 'Delegate', does: 'Starts a helper agent that runs its own loop.' },
  connect: { name: 'Connect', does: 'Calls a tool from a connected server (MCP).' },
  organise: { name: 'Organise', does: "Keeps Claude's own plan, tasks or questions for you." },
  other: { name: 'Other', does: "A tool Loop Pedal doesn't know yet." },
}

const ACT_OF_TOOL: Record<string, ActClass> = {
  Read: 'look',
  Glob: 'look',
  Grep: 'look',
  LS: 'look',
  NotebookRead: 'look',
  ToolSearch: 'look',
  LSP: 'look',
  Edit: 'change',
  MultiEdit: 'change',
  Write: 'change',
  NotebookEdit: 'change',
  Bash: 'run',
  BashOutput: 'run',
  KillShell: 'run',
  PowerShell: 'run',
  WebFetch: 'reach',
  WebSearch: 'reach',
  Agent: 'delegate',
  Task: 'delegate',
  Workflow: 'delegate',
  SendMessage: 'delegate',
  TodoWrite: 'organise',
  TaskCreate: 'organise',
  TaskUpdate: 'organise',
  TaskList: 'organise',
  TaskGet: 'organise',
  AskUserQuestion: 'organise',
  EnterPlanMode: 'organise',
  ExitPlanMode: 'organise',
  Skill: 'organise',
}

/** The class of action a tool takes. Unknown tools are Other, never guessed. */
export function actClassOf(tool: unknown): ActClass {
  if (typeof tool !== 'string' || tool === '') return 'other'
  if (tool.startsWith('mcp__')) return 'connect'
  return Object.hasOwn(ACT_OF_TOOL, tool) ? ACT_OF_TOOL[tool]! : 'other'
}

export type ActTally = Record<ActClass, number>

export function tallyActs(tools: readonly unknown[]): ActTally {
  const t: ActTally = { look: 0, change: 0, run: 0, reach: 0, delegate: 0, connect: 0, organise: 0, other: 0 }
  for (const tool of tools) t[actClassOf(tool)] += 1
  return t
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/** What is set on one beat in this project: the numbers a "Here" line is built from. */
export type BeatSetup = {
  /** Scripts (hooks) set on this beat, from every settings file. */
  scripts: number
  /** Of those, the ones that only print a note for Claude (remind pedals). */
  notes: number
  /** Of those, the ones that fire only after file edits. */
  editOnly: number
  /** Permission rules, for the Gate. */
  deny: number
  ask: number
  allow: number
}

/**
 * What this step does here, in this project, as short parts to show side by
 * side. Only fixed words and whole numbers, so the parts are safe to draw.
 */
export function hereParts(beat: StepBeat, s: BeatSetup): string[] {
  const runs = Math.max(0, s.scripts - s.notes)
  if (beat === 'start') {
    if (s.scripts === 0) return ['nothing added']
    return [s.notes ? `${plural(s.notes, 'note')} for Claude` : '', runs ? `${plural(runs, 'script')} ${runs === 1 ? 'runs' : 'run'}` : ''].filter(Boolean)
  }
  if (beat === 'prompt') {
    if (s.scripts === 0) return ['goes straight to Claude']
    return [s.notes ? `${plural(s.notes, 'note')} added` : '', runs ? `${plural(runs, 'script')} can refuse it` : ''].filter(Boolean)
  }
  if (beat === 'before') {
    return [`${plural(s.scripts, 'script')} can stop it`, `${s.deny} blocked`, `${s.ask} ask first`, `${s.allow} allowed`]
  }
  if (beat === 'after') {
    if (s.scripts === 0) return ['result goes straight back']
    const always = s.scripts - s.editOnly
    return [s.editOnly ? `${plural(s.editOnly, 'script')} after edits` : '', always > 0 ? `${plural(always, 'script')} after tools` : ''].filter(Boolean)
  }
  if (beat === 'finish') {
    if (s.scripts === 0) return ['straight back to you']
    return [`${plural(s.scripts, 'script')} ${s.scripts === 1 ? 'runs' : 'run'} first`]
  }
  return []
}
