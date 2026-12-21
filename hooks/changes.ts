// Ways to change how this session works: the catalogue on the Change it tab.
// Pure: data and checks, no I/O. Every sentence here is a claim shown to users, so each one is
// taken from HOOKS-NOTES.md, the engine's own types, or what Loop Pedal itself does.
//
// Two kinds of change:
//   live  Loop Pedal does it itself while it is installed and on (a sound, a spoken line).
//         It writes nothing to any settings file; the choice is kept in Loop Pedal's own store, per project.
//   built Loop Pedal writes it into this project's private settings file (.claude/settings.local.json):
//         a pedal (a hook) or a preset (rules). Those are made on the tab the card names, which
//         asks first where a change loosens anything, and Undo puts them back.

import type { StepClass } from './ontology'
import type { LiveChanges, SoundId } from '../types'

export type { LiveChanges, SoundId }
export const SOUNDS: readonly { id: SoundId; name: string; asset: string }[] = [
  { id: 'chime', name: 'Chime', asset: 'sounds/chime.wav' },
  { id: 'knock', name: 'Knock', asset: 'sounds/knock.wav' },
  { id: 'bell', name: 'Bell', asset: 'sounds/bell.wav' },
]

export type LiveKey = keyof LiveChanges

/** A stored value is untrusted: keep only fields that are exactly what this version writes. */
export function checkLive(x: unknown): LiveChanges {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
  const sound = (v: unknown): SoundId | undefined => (SOUNDS.some(s => s.id === v) ? (v as SoundId) : undefined)
  const out: LiveChanges = {}
  const done = sound(o.doneSound)
  const ask = sound(o.askSound)
  if (done) out.doneSound = done
  if (ask) out.askSound = ask
  if (o.doneSpeak === true) out.doneSpeak = true
  if (o.askSpeak === true) out.askSpeak = true
  return out
}

/** The next sound in the list after `id`, wrapping round: how the Sound button moves through them. */
export function nextSound(id: SoundId | undefined): SoundId {
  const i = SOUNDS.findIndex(s => s.id === id)
  return SOUNDS[(i + 1) % SOUNDS.length]!.id
}

/** What is said aloud when Claude needs your answer. Plain text; the subject is cut so a long command isn't read out whole. */
export function askLine(verbPhrase: string, max = 80): string {
  const one = verbPhrase.replace(/\s+/g, ' ').trim()
  const cut = one.length > max ? `${one.slice(0, max)}` : one
  return `Claude is asking to ${cut}.`
}
export const DONE_LINE = 'Claude is done.'

export type Card = {
  id: string
  title: string
  /** The step of the loop it acts on, in the ontology's names. */
  step: StepClass
  kind: 'live' | 'built'
  what: string
  writes: string
  effect: string
  risk: string
  undo: string
  /** live: the setting it switches. built: the tab where it is made. */
  live?: LiveKey
  goTo?: 'loop' | 'profiles' | 'board'
  goLabel?: string
}

const LIVE_WRITES = "Nothing in your settings files. Loop Pedal does it while it's installed and on, and remembers your choice for this project."
const MAC_ONLY = 'Plays on macOS only; a Linux or Windows terminal plays nothing.'

export const CARDS: readonly Card[] = [
  {
    id: 'done-sound', title: 'Play a sound when Claude finishes', step: 'handback', kind: 'live', live: 'doneSound',
    what: 'When Claude hands back to you, Loop Pedal plays a short sound. Pick Chime, Knock or Bell. A turn you interrupt makes no sound.',
    writes: LIVE_WRITES,
    effect: 'You can look away and still hear when it is your turn.',
    risk: `None to your files or to what Claude may do. ${MAC_ONLY}`,
    undo: 'Press Off.',
  },
  {
    id: 'ask-sound', title: 'Play a sound when a call needs your permission', step: 'gate', kind: 'live', live: 'askSound',
    what: 'When Claude Code decides a tool call needs permission, Loop Pedal plays a sound, so a waiting question is not missed. A script set to answer permission questions can answer it before you see it.',
    writes: LIVE_WRITES,
    effect: 'Claude waits less for you. It does not change which calls ask.',
    risk: `None to your files or to what Claude may do. ${MAC_ONLY}`,
    undo: 'Press Off.',
  },
  {
    id: 'done-speak', title: 'Say “Claude is done” aloud', step: 'handback', kind: 'live', live: 'doneSpeak',
    what: 'When Claude hands back to you, your computer says “Claude is done.” with its own voice.',
    writes: LIVE_WRITES,
    effect: 'Useful away from the screen, or with a screen reader.',
    risk: 'Anyone near you hears it. Uses the system voice (say on macOS); where there is none, nothing is said.',
    undo: 'Press Off.',
  },
  {
    id: 'ask-speak', title: 'Say aloud what Claude is asking to do', step: 'gate', kind: 'live', live: 'askSpeak',
    what: 'When Claude Code decides a tool call needs permission, your computer says what it is, for example “Claude is asking to run npm test.”',
    writes: LIVE_WRITES,
    effect: 'You can decide without looking first. It does not answer for you.',
    risk: 'It reads the command or file name aloud, which can include names or text you would rather keep private. Anyone near you hears it.',
    undo: 'Press Off.',
  },
  {
    id: 'run-after-edit', title: 'Run a command after every edit (a formatter or linter)', step: 'check', kind: 'built', goTo: 'loop', goLabel: 'Add it as a pedal',
    what: 'After Claude edits or writes a file, Claude Code runs a command you choose, such as npm run lint.',
    writes: 'A hook (PostToolUse, for Edit, Write and NotebookEdit) in this project’s private settings file, settings.local.json.',
    effect: 'Each edit waits for the command, up to 60 seconds. If it fails you see the error; Claude is not told.',
    risk: 'The command runs with your permissions after every edit, without asking you. Loop Pedal refuses commands it rates risky.',
    undo: 'Stop the loop it is in: that takes out exactly what it added. Undo works too.',
  },
  {
    id: 'run-on-finish', title: 'Run a command when Claude finishes (your tests)', step: 'handback', kind: 'built', goTo: 'loop', goLabel: 'Add it as a pedal',
    what: 'When Claude finishes, Claude Code runs a command you choose, such as npm test.',
    writes: 'A hook (Stop) in settings.local.json.',
    effect: 'Handing back waits for it, up to 120 seconds. If it fails you see the error; Claude is not sent back to fix it.',
    risk: 'The command runs with your permissions every time Claude finishes, without asking you. Loop Pedal refuses commands it rates risky.',
    undo: 'Stop the loop it is in, or Undo.',
  },
  {
    id: 'remind', title: 'Remind Claude of a note on every message', step: 'receive', kind: 'built', goTo: 'loop', goLabel: 'Add it as a pedal',
    what: 'Each time you send a message, a line you write (say, “use pnpm, not npm”) is added for Claude to read with it.',
    writes: 'A hook (UserPromptSubmit) in settings.local.json that prints your note.',
    effect: 'Claude sees the note every time, so it uses a little of the conversation’s room on each message. It does not show in the transcript.',
    risk: 'Claude reads it as context with your message. Anyone who can edit that file can change what Claude is told.',
    undo: 'Stop the loop it is in, or Undo.',
  },
  {
    id: 'careful', title: 'Ask before risky commands, and never read secrets', step: 'gate', kind: 'built', goTo: 'profiles', goLabel: 'Open Presets',
    what: 'The Careful preset: Claude asks before anything that reaches the network, installs, deletes or rewrites git history, and is refused reading .env files and SSH, cloud and token files.',
    writes: '34 ask-first rules and 11 block rules in settings.local.json.',
    effect: 'You are asked more often.',
    risk: 'A rule matches a command as written: the same act written another way gets through. Some shell commands can still reach files these rules cover.',
    undo: 'Turn off: it takes out only what it added. Undo works too.',
  },
  {
    id: 'away', title: 'Walking away: also ask before Claude edits its own settings', step: 'gate', kind: 'built', goTo: 'profiles', goLabel: 'Open Presets',
    what: 'The Away preset: everything in Careful, plus Claude asks before editing .claude, .mcp.json or ~/.claude. With Remote Control on, the questions come to your phone.',
    writes: '37 ask-first rules and 11 block rules in settings.local.json.',
    effect: 'You are asked more often, from wherever you are.',
    risk: 'The same limits as Careful.',
    undo: 'Turn off, or Undo.',
  },
  {
    id: 'sprint', title: 'Stop being asked about commands you always approve', step: 'gate', kind: 'built', goTo: 'profiles', goLabel: 'Open Presets',
    what: 'The Sprint preset: commands you have said yes to three or more times, and never no, run without asking. Risky commands never qualify.',
    writes: 'Allow rules in settings.local.json. You see each exact rule and confirm first.',
    effect: 'You are asked less often.',
    risk: 'This loosens: those commands then run without you seeing them first.',
    undo: 'Turn off, or Undo.',
  },
  {
    id: 'park', title: 'Switch a script (hook) off without deleting it', step: 'gate', kind: 'built', goTo: 'board', goLabel: 'Open Settings',
    what: 'Take one script out of its settings file and keep it aside, ready to put back.',
    writes: 'Removes that script from its settings file; Loop Pedal keeps a copy.',
    effect: 'Whatever the script did (a check, a block, a sound) stops.',
    risk: 'If the script was guarding something, that guard is gone until you put it back.',
    undo: 'Put it back from the same place, or Undo.',
  },
]
