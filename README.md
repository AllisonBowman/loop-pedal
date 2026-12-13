# Loop Pedal

**See the loop Claude runs on every message, with the pedals (hooks) set on each beat, live. Record a loop, keep the pedals you want, and play it back.** Breadboard, the board of every setting that controls what Claude may do, sits behind it.

Claude works in a loop: you send a message, then for each tool it uses there's a moment before the tool runs, the tool itself and a moment after, and finally Claude finishes. Hooks are pedals on those beats. They come from up to five settings files and plugins, they all run, and nobody sees them in one place. Loop Pedal draws the loop with every pedal on its beat and lights up the beat Claude is on.

![icon](.claude-plugin/icon.png)

## What it does

| Where | What you get |
|---|---|
| **Line above the prompt** | Loop Pedal, the beat Claude is on, ● when recording, ▶ the loops playing, how many things there are to check, and an **Open** button. |
| **Loop** (opens first) | The loop as a picture: 1 You send a message, then 2 Before a tool runs, 3 The tool runs and 4 After a tool runs (repeating for each tool), then 5 Claude finishes. In the Desktop app, VS Code and the phone apps it's a drawn ring with each beat's pedal count and the tools used so far; the terminal draws it in text. Under it, every hook from every settings file sits on its beat, with where it comes from. While Claude works, the beat it's on lights up. |
| **Your loops** | Saved loops, each a short list of pedals. **Play** writes them into this project's private settings file (asks first, naming every command). **Stop** takes out only what that loop wrote. |
| **Record a loop** | Press **Record**, work with Claude, press **Stop recording**. Commands that ran (say `npm run lint` after Claude edited files) become suggested pedals. Keep the ones you want, name the loop, save. Or build one by hand. |
| **Breadboard** | The settings board behind the loop: Overview, Settings, To check, History and Presets (see below). |
| **Ask** | Ask "why does Claude keep asking before `npm test`?" The answer is grounded in your settings and history. Secrets are redacted, and the helper can't change anything. |

### Pedals in this version

| Pedal | Beat | What it writes |
|---|---|---|
| Run a command | After Claude edits a file, When Claude finishes, When a session starts | A command hook: `<command> \|\| exit 1`, with a timeout (60 s, 120 s, 30 s) |
| Remind Claude | When you send a message, When a session starts | A hook that prints your note for Claude to read: `printf '%s\n' '<note>'`, 10 s timeout |

Commands are plain words joined by `&&` (no quotes, pipes, redirects or `$`), and anything the risk classifier rates risky is refused. A pedal can never send Claude back to work by failing: every command ends in `|| exit 1`, never exit 2. See [HOOKS-NOTES.md](HOOKS-NOTES.md) for the hook facts behind these choices.

### The mailbox loop

Leave a brief in a folder; the next Claude session picks it up, and when Claude finishes, its answer is filed next to the brief. Two hooks ship with the plugin and do nothing until a project opts in:

| Beat | Hook | What it does |
|---|---|---|
| When a session starts (`SessionStart`, fresh start or `/clear`) | `mailbox.mjs check` | Claims the oldest open brief and prints it, framed as a request from your mailbox, so Claude reads it as context. A resumed or compacted session gets a one-line reminder of its own brief instead of a new one. |
| When Claude finishes (`Stop`) | `mailbox.mjs reply` | Writes Claude's last message as `done/<brief>.reply.md` and moves the brief into `done/`. Later turns in the same session rewrite the reply, so it holds the latest answer. |

Turn it on for a project with `.claude/loop-pedal-mailbox.json`:

```json
{ "folder": "~/Mailbox/to-code" }
```

A brief is any `.md` file in that folder with a plain name (letters, digits, spaces, `._-`). Names sort oldest first, so `2026-12-13 0800 - duet - topic.md` works as is. The folder can be a synced one (iCloud, Google Drive for desktop, Dropbox) if the briefs are plain `.md` files.

```
to-code/
  2026-12-13 0800 - duet - topic.md          open
  2026-12-13 0800 - duet - topic.claim.json  claimed by a session
  done/
    2026-12-12 1600 - duet - other.md         finished
    2026-12-12 1600 - duet - other.reply.md   Claude's reply
```

The mailbox hooks always exit 0: they never block a prompt, never keep Claude from stopping and never send Claude back to work. They need `node` on your PATH and run on macOS and Linux. The Loop tab reads settings files only, so it does not draw these two yet. See [SAFETY.md](SAFETY.md), rule 14.

### Breadboard

Everything says what it does in plain words, with the real term once in brackets, and the exact rule text beside it.

| Tab | What you get |
|---|---|
| **Overview** | Your setup in numbers, how Claude Code decides on one action (scripts first, then Blocked, Ask first, Allowed, then the mode), which settings file wins, and buttons for what you came to do. |
| **Settings** | Every settings file, highest first, sorted into Blocked (deny), Asks you first (ask), Runs without asking (allow), Scripts on events (hooks) and other settings. Switch a script off without losing it, and back on later. Stop allowing a rule in one press. |
| **To check** | 22 checks across every file, marked Risky, Worth a look or For your information, with a reason and, where safe, a one-press fix (see [RULES.md](RULES.md)). A playing loop whose pedals were removed shows up here too. |
| **History** | Every tool call this session: Ran, Asked you or Blocked, with the exact rule or script that decided it. Commands you keep approving show up as suggestions. Risky ones never do. |
| **Presets** | **Careful**, **Away** and **Sprint**: which one fits, whether Claude asks more or less, and exactly what each adds. |

It also works where no board is drawn (Remote Control, `claude -p`):

```
/pedal                 open Loop Pedal
/breadboard            open it on Breadboard
/breadboard lint       list the things to check across every settings file
/breadboard why <q>    ask the helper about your setup
/breadboard undo       undo the last change here (asks first if it loosens or writes a script)
```

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install loop-pedal --marketplace AllisonBowman/loop-pedal
```

Answer `y` to add the marketplace, then pick a scope. From a shell:

```
claude plugin install loop-pedal --marketplace AllisonBowman/loop-pedal
```

To run it from a local folder while developing: `claude --plugin-dir ./loop-pedal`.

Requires Claude Code 2.1.287 or later (mods). If you used Breadboard before, switch any scripts you parked in it back on first, because Loop Pedal keeps its own store, then uninstall Breadboard.

## Walking away from your computer

Anthropic already ships phone approvals: **Remote Control** sends permission prompts to the Claude app with push notifications. Loop Pedal doesn't compete with that. It makes it safe to rely on:

1. On the Presets tab, press **Apply Away**. Risky commands (push, delete, network, infrastructure) always ask, `.env` and SSH/AWS keys can't be read, and Claude can't edit its own `.claude/` settings without asking.
2. Under Away, press **Connect my phone** (it runs `/remote-control` for you, after a confirm) and turn on **Push to my phone when Claude needs an answer** (`inputNeededNotifEnabled` in your user settings).
3. Optional: turn on **Connect every new terminal session to my phone** (`remoteControlAtStartup`). In the Desktop app, auto-connect is its own switch: Settings, then Code, then "Connect new sessions to Remote Control".
4. Prompts that matter reach your phone. Routine work keeps going.

## Safety model

- **Loop Pedal never changes a permission verdict.** Its `tool.check` hook only observes and returns Claude Code's own decision. If it fails, the verdict stands.
- **Anything that loosens safety, or writes a hook, takes a second press** that shows exactly what changes: switching any script off, switching one back on (with its full command), adding allow rules, turning off a tightening preset, and undoing a tightening. Removing an allow rule or applying Careful/Away doesn't ask, because those only tighten. A pending confirmation is cleared by any other action, so it can't approve something else.
- **The classifier fails closed.** Unknown commands, shell tricks, wrappers and writes into `.claude`, `.git` or shell rc files rate risky or never-auto. 54 attack inputs from an adversarial review are regression tests.
- **Risky and never-auto commands are never suggested** as allow rules, however often you approve them. One-word families only ever get the exact command, never a wildcard. Test and build commands are labelled "runs project code", because a prompt-injected edit to `package.json` runs there too.
- **Loop Pedal's own store is untrusted input.** Switched-off scripts, the undo journal and preset records are checked against your real settings paths and each profile's own rules before anything is written.
- **Every edit is versioned and undoable per project.** Writes only land if the file hasn't changed since Loop Pedal read it. The undo list records what each edit did (the rules or hooks it added or removed), never a copy of your settings file, so keys in your `env` never end up in Loop Pedal's store. Undo reverses just that change and keeps anything edited since.
- **Managed policy and `--settings` are read-only** in Loop Pedal.
- **Beyond rules and hooks, Loop Pedal touches exactly two settings and one command**, each only when you press a button: `remoteControlAtStartup` and `inputNeededNotifEnabled` in your user settings, and `/remote-control`. Turning auto-connect on and running `/remote-control` both ask first, because they open the session to your phone. A switch your organisation sets is shown but has no button.
- **Pedals are the only hooks Loop Pedal writes, and only into this project's private file.** Play always asks first and names every command in full; the confirm plays exactly what it showed. Saved loops are untrusted: every pedal is checked again when it is listed and when it is played. Recorded commands are only suggestions, each kept by hand, and risky commands are never suggested or played. Stop removes only what that loop wrote, and hands a pedal another playing loop also uses to that loop.
- **The helper on the Ask tab is tool-less.** It reads a redacted briefing, treats file contents as data and not instructions, and can only suggest.

See [SAFETY.md](SAFETY.md) for the threat model.

## Develop

```
claude plugin validate .
claude plugin test .
```

`hooks/engine.ts` is pure logic (no I/O): the lint rules, risk classifier, presets and friction suggestions. `hooks/loop.ts` is pure logic for pedals and loops: beats, checks, quoting, suggestions from a recording, play and stop with ownership, and multi-hook undo. `hooks/register.tsx` is the mod: the board, the observers and the edits. `mailbox/mailbox.mjs` is the mailbox loop, plain Node with no dependencies; its tests run with `node --test tests/mailbox.test.mjs`.

## License

MIT
