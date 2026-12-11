# Safety model and threat model

Loop Pedal (with Breadboard, its settings board) edits the files that decide what an AI agent may do on your computer, and it writes hooks: scripts that run with your permissions. It is held to a higher bar than a normal dashboard.

## Principles

1. **Observe verdicts, never make them.** The `tool.check` hook awaits Claude Code's own decision and returns it unchanged. Its `.catch` also passes the verdict through. Loop Pedal has no code path that answers `allow` or `deny`.
2. **Tightening is one press. Loosening, or writing a hook, is two.** Removing an allow rule and applying Careful or Away happen at once. Switching any script (hook) off, switching one back on, adding allow rules, turning off a tightening preset and undoing a tightening all show a confirm banner with the exact change spelled out. The banner carries a frozen copy of what it describes, and any other action clears it.
3. **Deny and ask rules can't be removed from Breadboard,** except the ones a Breadboard profile added itself, and that takes a confirm. Edit any others by hand, deliberately.
4. **Managed policy and `--settings` are read-only.**
5. **Optimistic concurrency.** Every write uses `$.fs.write(..., { ifVersion })`. If Claude Code, an editor or the agent changed the file since Breadboard read it, nothing is written and the board refreshes.
6. **Exact undo, per project.** Each edit is journalled as the operation it performed (rules or a hook added or removed), never as file text, so secrets elsewhere in your settings are never copied into Breadboard's store. Undo inverts that operation against the file as it is now, keeping edits made since. Whether an undo needs a confirm is judged from the operation itself, never from a flag in the store: anything that loosens or writes a hook asks first, and the confirm covers only the entry it showed. Only you can run `/breadboard undo` (typed, or from your phone), never another session, a channel or a scheduled task.
7. **Profiles own their rules, and hand them over.** A profile records the rules it added. Turning it off removes only those, never rules you added yourself. A rule another active profile also stands for stays, and that profile takes it over, so it comes out when that profile goes off. A profile counts as missing rules against everything it stands for, not just what it added.
8. **Suggestions are conservative.** The friction miner only suggests command families you approved three or more times and never refused. It never suggests anything the classifier rates risky or never-auto. Commands that run project code are labelled as such.
9. **The helper (Ask tab) is a reader.** It's a tool-less model call over a redacted briefing, and its system prompt tells it to treat everything in the briefing as data. It can't press buttons. Its answers to `/breadboard why` are labelled as model-written.
10. **Loop Pedal's own store is untrusted.** Anything an agent with file access could have planted there (parked hooks, undo entries, profile records, saved loops, play records) is checked before use: paths must be one of this session's three settings files, and a profile record only counts for rules that profile itself would add.
11. **Two settings and one command, by name.** Besides rules, pedals (below) and switching scripts off and on, Loop Pedal writes only `remoteControlAtStartup` and `inputNeededNotifEnabled`, only in user settings, and runs only the built-in `/remote-control`, each from a button press. The command name is fixed in code, never read from the store or a pending confirm. Turning auto-connect on, and connecting now, ask first. The undo journal accepts only these two keys with true, false or unset, and undoes one only if the file still holds the value Breadboard wrote.
12. **Pedals are narrow, asked for, and owned.** The only hooks Loop Pedal writes are pedals, only into this project's private file (`.claude/settings.local.json`). A run pedal is plain words joined by `&&`, rated safe, routine or runs-code by the fail-closed classifier, and written as `<command> || exit 1` with a short explicit timeout, so it can't exit 2 and send Claude back to work. A reminder is printed as data with `printf '%s\n'` and single-quote escaping, never run. Play always asks first and names every hook in full; the confirm carries a frozen copy and refuses if the loop changed. Saved loops and play records are untrusted: every pedal is rebuilt and checked when listed, when played and when stopped, and the multi-hook undo entry only accepts hooks a valid pedal would produce. A recording keeps Claude's commands in session state only; each becomes a pedal only if you press Keep. Stop removes only what that loop wrote, and a pedal another playing loop also uses is handed to it.
13. **The drawn loop holds fixed words only.** The picture on the Desktop app, VS Code and the phones is built from fixed labels and whole numbers (pedal counts, tools used). No command, tool name, file name or loop name goes into its markup, so a settings file or the store can't change or inject into it. The surface draws it as an image, with no script.

## Threats considered

| Threat | Mitigation in this prototype | Later |
|---|---|---|
| Agent edits its own settings to escalate (for example adds `Bash(*)` to settings.local.json) | The Away profile asks before Edit/Write of `.claude/**` and `.mcp.json`. The linter flags broad allows on the next refresh. Claude Code also protects `.claude` paths. | A ConfigChange watcher that pushes a notice to the phone |
| Prompt-injected command that looks routine (`npm test` after the agent edited package.json) | Labelled "runs project code". Away keeps network and destructive families on ask. | Show files changed since the last approval |
| Classifier bypass through shell tricks | Fails closed: unknown commands are risky. `$()`, backticks, heredocs, process substitution, `eval`, `xargs` and pipes into a shell or interpreter are never-auto. Control words (`if`, `for`, `{`), quotes, backslashes, wrappers (`env`, `timeout`, `nice`, `command`) and absolute paths are stripped before matching. Writes into `.claude`, `.git`, `.mcp.json` or shell rc files are never-auto. | A real shell parser, and fuzzing |
| Farming a wildcard allow rule through repeated approvals | Suggestions come from the raw command (never the trimmed display text). A family that ever included a risky command is never suggested. One-word families only get the exact command. Every suggested rule is re-checked as a rule. | — |
| Planting entries in Breadboard's store | Parked rows, journal entries and profile records are validated against real settings paths and the profiles' own rules; store changes are journalled as semantic deltas. | Sign the store |
| A repository rerouting Claude Code (`ANTHROPIC_BASE_URL` in project settings, as in CVE-2025-59536 / CVE-2026-21852) | Lint flags it as high, along with `NODE_OPTIONS`, `BASH_ENV`, auto-enabled MCP servers and sandbox exclusions. | — |
| Secrets leaking into the store or the model | Token-shaped strings are redacted before anything is recorded, shown or sent | Entropy-based detection |
| Approval fatigue | Activity shows approve rates. Sprint turns the commands you always approve anyway into rules, so the prompts that remain carry signal. | Rate-limit warnings |
| Undo after a profile change that wrote no file (Careful handing its rules to Away, or a profile whose rules were already in place) | Those changes aren't journalled, so a later Undo can restore an older profile record. It errs strict: the rules stay in the file with no owner, and a second Undo clears them. | Journal store-only profile changes too |
| A plugin that can run slash commands | Breadboard runs one fixed built-in, `/remote-control`, behind a confirm. Its own `/breadboard undo` refuses runs from plugins, peers, channels and scheduled tasks. The band and the command run from a button are tested with mocks only; how they behave in a live terminal and the Desktop app is not yet verified. | Check live |
| A recorded or planted command becoming a pedal that runs with no prompt | Suggestions only from commands that ran, classifier-gated, plain words only, each kept by hand; saved loops re-checked at list and play time; Play names every command and confirms exactly what it showed. Tested with a planted loop and a planted multi-hook undo entry. | Sign the store |
| Loop Pedal itself failing open | Observers are best-effort and never gate. Edits are atomic per file, guarded by version, and journalled. | — |

## Not in scope

Breadboard does not approve tool calls from your phone. Anthropic's Remote Control does, with Trusted Devices available. A third-party approval channel would add attack surface (push-topic leakage, spoofed approvals, time-of-check/time-of-use gaps) for no gain on subscription plans.

## Adversarial review (December 2026)

A separate reviewer, who had not seen the code being written, attacked the prototype and reported twelve findings. All are fixed (two were only partly fixed in the first pass and finished after a second review), and their attack inputs are regression tests in `tests/engine.test.ts` and `tests/pane.test.tsx`.

| # | Finding | Fix |
|---|---|---|
| 1 | Suggestions could propose `Bash(bash *)`, `Bash(git *)` | One-word families get the exact command only; every rule re-checked; risky families never suggested |
| 2 | The classifier failed open on unknown commands | Unknown commands rate risky |
| 3 | The "safe" tier allowed writes (`tee`, redirects into `.claude`) | Write targets are checked; protected paths are never-auto |
| 4 | Broad rules were under-rated | Wildcards on one-word heads, interpreters, `env`/`timeout`, home-wide Read/Edit and whole MCP servers rate risky or never |
| 5 | The store was trusted; Restore could plant a hook without a confirm | Store validated; Restore confirms with the full command |
| 6 | Undo could loosen without a confirm, and the journal was global | Per-project journal; the need to confirm is judged from what the undo does; person-only command |
| 7 | Some Away rules were dead (`Write(...)`) or too narrow (`./.env`) | `Edit(...)` rules, `**/.env` and key folders |
| 8 | Profile state could claim to be on when its rules were gone (including Careful, then Away, then Careful off) | Missing rules judged against each profile's whole patch; rules another profile stands for stay and are handed over; reported on the Presets tab and as a Risky finding on the To check tab |
| 9 | A confirm could outlive what it described; not every park asked | Frozen payloads, cleared by any action; every park asks |
| 10 | Redaction gaps (`-p` passwords, URL credentials, ntfy topics, signed URLs), and the undo journal stored whole copies of settings files | Broader patterns, tested case by case; the journal now stores operations, never file text |
| 11 | Friction evidence came from the trimmed, redacted display text | Risk and family come from the raw command; trimmed subjects count as risky |
| 12 | Smaller issues: park-id collisions, path prefix without separator, undefined file versions, unlabelled model output | Unique park ids, exact settings-path matching instead of prefixes, refuse to write without a version, labelled output |
