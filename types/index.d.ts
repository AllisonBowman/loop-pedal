// Loop Pedal's state contract: every $.state value the mod keeps, by key.

export type BoardTab = 'session' | 'changes' | 'loop' | 'home' | 'board' | 'lint' | 'activity' | 'profiles' | 'mechanic'

/** The beat Claude is on in the current turn, as the Loop tab draws it. */
export type Live = {
  phase: 'idle' | 'prompt' | 'before' | 'tool' | 'after' | 'finish'
  tool: string
  subject: string
  /** Tools that ran this turn. A blocked or refused call is not one. */
  laps: number
  /** The call named here was blocked or refused, so it stopped at the Gate step. */
  refused?: boolean
}

export type SnapshotLayer = {
  source: 'policy' | 'flag' | 'local' | 'project' | 'user'
  path?: string
  settings: Record<string, unknown>
  /** The file's text failed to parse as JSON (Breadboard will not edit it). */
  isBroken?: boolean
}

export type SnapshotFinding = {
  id: string
  severity: 'high' | 'warn' | 'info'
  title: string
  detail: string
  itemIds: string[]
  fix?: { kind: 'remove-rule' | 'park-hook'; itemId: string; tightens: boolean }
}

export type SnapshotParked = {
  /** Unique per park: when, which file, which hook. */
  parkId: string
  path: string
  id: string
  source: 'policy' | 'flag' | 'local' | 'project' | 'user'
  event: string
  matcher: string
  handler: Record<string, unknown>
  parkedAt: number
}

export type SnapshotApplied = { allow: string[]; ask: string[]; deny: string[]; at: number; missing?: string[] }

/** A pedal as Loop Pedal keeps it; hooks/loop.ts checks every one before use. */
export type SnapshotPedal = { kind: 'run' | 'remind'; beat: 'after-edit' | 'finish' | 'start' | 'prompt'; command?: string; note?: string }

/** A saved loop, already checked: anything it couldn't keep is in `dropped`. */
export type SnapshotLoop = { id: string; name: string; pedals: SnapshotPedal[]; dropped: string[] }

/** A loop playing in this project: its pedals, the ones it wrote itself, and how many are gone from the file. */
export type SnapshotPlaying = { name: string; pedals: SnapshotPedal[]; added: SnapshotPedal[]; at: number; missing: number }

export type Snapshot = {
  at: number
  root: string
  layers: SnapshotLayer[]
  findings: SnapshotFinding[]
  parked: SnapshotParked[]
  profiles: Record<string, SnapshotApplied>
  suggestions: { prefix: string; rules: string[]; asked: number; approved: number; risk: string; why: string }[]
  loops: SnapshotLoop[]
  playing: Record<string, SnapshotPlaying>
}

/** A recording in progress: what Claude did, turn by turn, in this session only. */
export type Recording = {
  on: boolean
  turn: number
  steps: { id: string; turn: number; tool: string; command?: string; decision: 'allow' | 'ask' | 'deny'; outcome?: 'ran' | 'refused' }[]
}

/** A loop being put together: suggestions from a recording, or pedals added by hand. Nothing is saved until Save loop. */
export type Draft = {
  pedals: { pedal: SnapshotPedal; reason: string; keep: boolean }[]
  skipped: number
  /** Which kind of pedal the Add field makes, e.g. 'run:after-edit'. */
  add: string
}

export type ActivityRow = {
  at: number
  tool: string
  subject: string
  decision: 'allow' | 'ask' | 'deny'
  rule?: string
  hook?: string
  setting?: string
  reason?: string
  outcome?: 'ran' | 'refused'
  /** The call was let through, or you said yes to it, and then it came back refused. */
  stopped?: boolean
  id?: string
  /** Classified from the full raw command at record time. */
  risk?: 'safe' | 'routine' | 'runs-code' | 'risky' | 'never'
  prefix?: string
  /** The message (turn) this call came under, when the pane saw that message start. */
  turn?: string
}

/** A sound Loop Pedal ships. */
export type SoundId = 'chime' | 'knock' | 'bell'
/** The changes Loop Pedal makes itself (no settings file), as kept for one project. Absent means off. */
export type LiveChanges = { doneSound?: SoundId; askSound?: SoundId; doneSpeak?: boolean; askSpeak?: boolean }

/** A message you sent in this session, as the story of the session tells it. */
export type TurnRow = { id: string; at: number; text: string }

/** A pending confirmation: the exact words shown and the exact payload confirmed. */
export type Pending = { kind: 'park' | 'restore' | 'profile' | 'unprofile' | 'allow' | 'undo' | 'phone-auto' | 'phone-connect' | 'loop-play'; arg: string; text: string; rules?: string[] }

export type Mechanic = { status: 'idle' | 'thinking' | 'done' | 'error'; question: string; answer: string }

declare module 'claude-code' {
  interface PluginState {
    'loop-pedal': {
      tab: BoardTab
      live: Live
      recording: Recording
      draft: Draft | null
      snapshot: Shaped<Snapshot | null>
      activity: Shaped<ActivityRow[]>
      /** The messages you sent in this session, newest last, so the story can tell each turn. */
      turns: TurnRow[]
      /** The live changes on for this project, as loaded from Loop Pedal's store. */
      changes: LiveChanges
      confirm: Pending | null
      notice: string
      mechanic: Mechanic
      /** Whether the longer explanations are showing. */
      help: boolean
    }
  }
}
