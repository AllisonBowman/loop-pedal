# Loop Pedal

**See the loop Claude runs on every message, with the pedals (hooks) set on each beat, live. Record a loop, keep the pedals you want, and play it back.** Breadboard, the board of every setting that controls what Claude may do, sits behind it.

Claude works in a loop: you send a message, then for each tool it uses there's a moment before the tool runs, the tool itself and a moment after, and finally Claude finishes. Hooks are pedals on those beats. They come from up to five settings files and plugins, they all run, and nobody sees them in one place. Loop Pedal draws the loop with every pedal on its beat and lights up the beat Claude is on.

![icon](.claude-plugin/icon.png)

## Pictures first

The Loop tab and four Breadboard tabs lead with a drawing, and the longer sentences wait behind **? Explain**. **This session** and **Change it** are in words. In the Desktop app, VS Code and the phone apps the drawings are pictures; the terminal gets short coloured rows that say the same thing.

![The loop, the setup tiles, the decision ladder, the file stack, the history strip and the preset dial](docs/pictures.png)

| Tab | Its picture |
|---|---|
| Loop | The ring, with the beat Claude is on lit up. Under it, only the beats that hold pedals. |
| Overview | Four tiles (run without asking, ask first, blocked, scripts), the ladder one action goes down, and the stack of settings files with the winner on top. |
| To check | Three counters: Risky, Worth a look, For your info. |
| History | One bar for how calls were decided, and a strip of the last 40, oldest first and read like text: a disc was not asked, a diamond asked you, a square was blocked. |
| Presets | A dial from "Claude asks more" to "asks less", with a pin for each preset: filled when it is on, hollow when it is off, and marked "rules gone" when it is on but rules of its own are gone from the file, or "can't read" when the file can't be read. |

A picture only ever holds fixed words and whole numbers, so nothing in a settings file can change one. Rules, commands and confirmations are still shown as exact text.

## What kind of step is this?

Every step of the loop carries two labels: the **class** it belongs to, and what it does **here**, in this project, worked out from your own rules and scripts.

| Step | Class | What Claude Code is doing | A script (hook) here can | "Here" reads like |
|---|---|---|---|---|
| 0 When a session starts | **Prepare** | Loads your settings, memory and tools | Add notes for Claude. It can't block anything. | `1 note for Claude` |
| 1 You send a message | **Receive** | Takes in your message and hands it to Claude | Add context, or refuse the message | `goes straight to Claude` |
| 2 Before a tool runs | **Gate** | Decides whether the tool may run: stop, ask you, or let through | Stop the tool, change it, or approve what no rule covers. No other step can stop a tool. | `2 scripts can stop it · 4 blocked · 3 ask first · 12 allowed` |
| 3 The tool runs | **Act** | The tool itself runs | Nothing. The tool is the step. | `Look 14 · Change 5 · Run 9` (calls that ran) |
| 4 After a tool runs | **Check** | Hands the result back to Claude | Inspect what happened and tell Claude. It can't undo it. | `1 script after edits` |
| 5 Claude finishes | **Hand back** | The turn returns to you | Run a last check, or send Claude back to work | `straight back to you` |

Inside **Act**, each tool call is one kind of action:

| Class | Tools | What it does |
|---|---|---|
| Look | Read, Glob, Grep | Reads or searches files. Changes nothing. |
| Change | Edit, Write, NotebookEdit | Edits or writes a file |
| Run | Bash | Runs a shell command |
| Reach out | WebFetch, WebSearch | Fetches or searches the web |
| Delegate | Agent | Starts a helper agent with its own loop |
| Connect | any `mcp__…` tool | Calls a tool from a connected server |
| Organise | TodoWrite, AskUserQuestion, plan mode | Keeps Claude's own plan, tasks or questions |
| Other | anything else | A tool Loop Pedal doesn't know yet. Never guessed. |

The class shows as a tag on each step of the ring, under each step's name, in the line above the prompt, and beside every call on History, which also charts the session by kind of action. The classes live in `hooks/ontology.ts`.

## What the numbers cause

A count says how many. Under it, Loop Pedal says what happens because of them: which kind of action, on what, and why it matters, built from your own rules.

```
2 Before a tool runs
class Gate
here  2 scripts can stop it · 4 blocked · 4 ask first · 5 allowed
✕ Refused if Claude tries to · 4
  read  any file named .env in this project · anything under ~/.ssh
        → reads secrets
  run   rm -rf …
        → recursive or forced delete
  no effect · 1 Write(./.claude/**)
        → a path rule counts only when written as Edit(…), not Write(…)
? You're asked if Claude tries to · 4
  edit  anything under .claude in this project
        → edits agent, git or shell configuration
  run   git push … · curl … · gh …
        → publishes to a remote
· Some shell commands can still reach files these rules cover.
· A command rule matches the command as written: the same act written another way gets through.
✓ Not asked if Claude tries to · 5
  run   any command at all · npm test … · ls … · git status
        → runs your project's scripts
  use   create_issue from the github server
Runs before a command (Bash). It can stop it, change it, or approve what no rule covers
  ↯ ~/.claude/hooks/last-week-guard.sh
  ■ Hook script is missing: ~/.claude/hooks/last-week-guard.sh
```

The same breakdown sits under the ladder on Overview and on each preset card that has rules to show. Under "+34 ask first" it says what the 34 rules the press would add are for; on a card that is on, what the rules in place are for. On Settings, every rule and script has its plain-words meaning beside the exact text. The wording comes from `hooks/explain.ts`.

Each sentence says only what Claude Code does with the rule or script:

| The pane says | Because |
|---|---|
| **Refused if Claude tries to** (not "Claude can never") | A rule decides the calls it matches. A command rule matches the command as written: blocking `rm -rf …` does not block `find … -delete`. |
| **no effect** | Claude Code never applies the rule: a path written as `Write(…)` or `Grep(…)` in place of `Edit(…)` or `Read(…)`, an MCP rule with brackets, a rule on a tool's own field such as `command:`, or a rule that a stricter one always beats (a blocking rule beats ask-first and allow; an ask-first rule beats allow). A rule is called beaten only when that is certain: the same rule, the whole tool, or a command family that holds it. It is still counted, so the totals match the tiles. |
| **exception** | A blocking or ask-first path that starts with `!` refuses nothing. It takes the paths it matches back out of the relative path rules listed before it in the same file, so an allow rule for those paths still decides them. |
| **in this project**, **in your ~/.claude folder** | A path starting with one `/` starts at the settings file that holds the rule, not at the disk. Only `//` starts at the disk, and `~/` at your home folder. A path with `..` in it is shown as written, with no folder named. |
| **whatever matches**, **commands matching** | Claude Code's pages give the pattern no plain meaning, so the pane shows it as written and never says it beats another rule: `Bash(* *)` (it needs a space in the command, so it is not every command), `Bash(:*)`, empty brackets (`Bash()`, `Edit()`, `WebFetch()`), and `Write(*)` or `Grep(*)` anywhere but an allow rule on `Write` or `NotebookEdit`. Only `Bash` and `Bash(*)` read "any command at all", on Overview and on To check alike. To check still flags an allow rule made of wildcards alone, and says it may match most commands. |
| **the widest rule first** | A row shows four items and then "+N more": any tool at all, then a whole tool or MCP server, then the whole disk or home folder, then the whole project (for a path that starts with one `/`, the whole folder its settings file starts in), then the rest by risk. "any command at all" is never among the hidden ones. |
| **Never runs:** and the reason | The script is set, and Claude Code skips it: every script is switched off (`disableAllHooks`; set in your own files, it leaves your organisation's scripts running), the event name is misspelt, an `if` sits on an event that doesn't support it, or the matcher of a script set before or after a tool names MCP servers only (`mcp__memory`, or a list of such names), which is the name of no tool. |
| **A failure isn't reported to Claude** | The script is a Loop Pedal pedal, which always ends in `\|\| exit 1`. |

### In the terminal: one line per step

A terminal panel can be ten rows tall, so there the Loop tab gives each step one line:

```
○ Waiting for your next message.
○ 0 When a session starts Prepare ↯3 ■1
○ 1 You send a message Receive
○ 2 Before a tool runs Gate ↯1
○ 3 The tool runs Act
○ 4 After a tool runs Check ↯1
○ 5 Claude finishes Hand back ↯2 ▲1 1 off
↺ 2–4 repeat per tool · ? opens all
```

| On the line | Means |
|---|---|
| `Prepare`, `Gate`, … | The step's class |
| `↯3` | Three scripts (hooks) are set on this step |
| `■1` | One finding marked Risky is about a script on this step |
| `▲1` | One finding marked Worth a look is. A step can carry both marks. |
| `1 off` | One of the scripts set on this step never runs |
| `Bash git status finished · 1 done` | The top line while Claude works: the call, and how many tools have run this turn. A call that was blocked or refused reads `was refused` and is not counted, and that includes a call another plugin refused after it was let through. A tool that started and then failed is counted: it ran. When a script rewrote the command, the line names the command that was checked, not the one Claude sent. |

The step Claude is on opens by itself and shows the full breakdown above; once Claude finishes, every step closes again. **? Explain** opens every step at once. The Desktop app, VS Code and the phone apps always show every step open, under the ring.

## What it does

| Where | What you get |
|---|---|
| **Line above the prompt** | Loop Pedal, the beat Claude is on, ● when recording, ▶ the loops playing, how many things there are to check, and an **Open** button. |
| **This session** (opens first) | What Claude Code did with your last message, step by step, in sentences: what you sent, each tool Claude asked to use, what decided whether it ran (the rule and the settings file that holds it, a script, a setting, or the permission mode), what happened, and that Claude handed back to you. Earlier messages are summed up below it. Before your first message it says what is set up for the next one. It says only what the pane recorded: where a call's record names no rule or script, it says so. |
| **Change it** | Ways to change how this session works, by the step they act on. Each card says what it does, its effect, its risk, and (with **? Explain**) what it writes and how to undo it. **Loop Pedal does these itself** and writes no settings file: a sound when Claude finishes or a call needs permission (Chime, Knock or Bell; macOS only), and saying “Claude is done” or what Claude is asking to do aloud with the system voice. All four start off. Anyone near you can hear a spoken question, which names the command or file. The choice is kept in Loop Pedal's store for this project and stops when Loop Pedal is off. **Written into this project's settings**: a command after every edit or when Claude finishes, a note on every message (pedals), the Careful, Away and Sprint presets, and switching a script off. Those cards open the tab where each is made. |
| **Loop** | The loop as a picture: 1 You send a message, then 2 Before a tool runs, 3 The tool runs and 4 After a tool runs (repeating for each tool), then 5 Claude finishes. In the Desktop app, VS Code and the phone apps it's a drawn ring with each beat's pedal count and the tools used so far; the terminal draws it in text. Under the ring, each beat that holds pedals lists them, with where each comes from. While Claude works, the beat it's on lights up. |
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

### Breadboard

Everything says what it does in plain words, with the real term once in brackets. Settings shows every rule and script as written, cut to the pane's width. Press **? Explain** on any tab for the longer explanations and the glossary.

| Tab | What you get |
|---|---|
| **Overview** | Your setup in numbers, then **Your changes**: every sound, spoken line, preset, playing loop and switched-off script, each with an **Adjust** button to the place it is changed. Then how Claude Code decides on one action (scripts first, then Blocked, Ask first, Allowed, then the mode), which settings file wins, and buttons for what you came to do. The mode shown is the one your files start in; the mode you are in right now shows under the prompt. |
| **Settings** | Every settings file, highest first, sorted into Blocked (deny), Asks you first (ask), Runs without asking (allow), Scripts on events (hooks) and other settings. Switch a script off without losing it, and back on later. Stop allowing a rule in one press. |
| **To check** | 22 checks across every file, marked Risky, Worth a look or For your information, with a reason and, where safe, a one-press fix (see [RULES.md](RULES.md)). A playing loop whose pedals were removed shows up here too. |
| **History** | The last 150 tool calls of this session: Not asked, Asked you or Blocked, with the exact rule or script that decided it, and your answer where you were asked. The counts on top are of how each call was decided (not asked, asked you, blocked): a call you approved also ran. A call that was let through and still came back refused says `then refused`. The chart by kind of action counts only the calls that ran. Commands you keep approving show up as suggestions. Risky ones never do. |
| **Presets** | **Careful**, **Away** and **Sprint**, each judged against `settings.local.json` as the pane last read it: every 4 seconds, after each change the pane makes, and on **Refresh**. A card that is off counts and lists only what **Apply** would add ("+3 ask first"): rules as written, blocking first, as many whole rules as fit in about twice the pane's width (six at most; a first rule longer than that is cut), then "+N more". When some of the preset's rules are already in the file (same text in the same list), it says how many; when all are, that Apply only turns the preset on; when the file can't be read as settings, that it can't tell, and Apply writes nothing. After a press that writes, the notice says how many rules it added. A card that is on counts and lists which of its rules are in the file ("In place: 34 ask first", no "+"), and its top line says how many are missing, if any. **Turn off** removes the rules that preset added, plus any it took over from a preset turned off before it, except those another preset that is on needs, so it can remove fewer than the card shows. **Sprint** shows what it would allow once it has a suggestion, and asks first. **? Explain** adds which one fits and whether Claude asks more or less, and gives the counts as a sentence. |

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

- **Sounds and speech are off until you turn them on.** They change no verdict and write no settings file.
- **What it keeps.** For the session: the first 200 characters of your last 30 messages and the last 150 tool calls. Across sessions, in its own store: counts of commands you were asked about with one example of each, saved loops, preset records, switched-off scripts, undo entries and your sound choices. Token-shaped strings are removed from messages, tool calls and examples first; recordings, saved loops, switched-off scripts and undo entries keep commands as written. Nothing is sent anywhere unless you ask the helper a question; then a redacted briefing of your settings and recent decisions goes to a Claude model.

See [SAFETY.md](SAFETY.md) for the threat model.

## Develop

```
claude plugin validate .
claude plugin test .
```

`hooks/engine.ts` is pure logic (no I/O): the lint rules, risk classifier, presets and friction suggestions. `hooks/loop.ts` is pure logic for pedals and loops: beats, checks, quoting, suggestions from a recording, play and stop with ownership, and multi-hook undo. `hooks/ontology.ts` is the classes: what kind of step each beat is, what kind of action each tool is, and what a step does in this project. `hooks/explain.ts` turns a rule or a script into plain words and groups rules by what they cause. `hooks/story.ts` words This session, and `hooks/changes.ts` holds the Change it cards. `hooks/loopsvg.ts` and `hooks/pictures.ts` draw the pictures from fixed words and whole numbers only. `hooks/register.tsx` is the mod: the board, the observers and the edits.

## License

MIT
