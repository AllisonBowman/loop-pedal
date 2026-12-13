# Hook facts the pedal engine relies on

Source: Anthropic's hooks reference, https://code.claude.com/docs/en/hooks (read 2026-12-11). Short quotes; where the page is silent, the conservative choice is noted.

## Per event

| Event | Exit 2 | Other non-zero | Exit-0 stdout | Matcher |
|---|---|---|---|---|
| SessionStart | "Shows stderr to user only" | non-blocking error | "Claude Code adds a SessionStart hook's plain-text stdout to Claude's context" | how the session started: `startup`, `resume`, `clear`, `compact`, `fork` |
| UserPromptSubmit | "Blocks the prompt." | non-blocking error | "Claude Code adds plain-text stdout as context that Claude can see and act on"; "Neither channel produces a visible transcript entry" | "no matcher support \| always fires on every occurrence" |
| PreToolUse | "Blocks the tool call" | "Non-blocking error: your hook exits with any other code" | not stated | tool name, e.g. `Bash`, `Edit\|Write`, `mcp__.*` |
| PostToolUse | "Shows stderr to Claude; the tool already ran" | non-blocking | not stated (conservative: assume Claude does not see it) | tool name |
| Stop | "Prevents Claude from stopping, continues the conversation" | non-blocking | not stated (conservative: assume Claude does not see it) | "no matcher support \| always fires on every occurrence" |

- Matcher syntax: "Only letters, digits, `_`, `-`, spaces, `,`, and `|`" is an exact string or list; anything else is a "JavaScript regular expression, unanchored". `"*"`, `""` or omitted matches all.
- File-edit tool names on the page: `Edit`, `Write`, `NotebookEdit`. `MultiEdit` isn't mentioned, so the pedal matcher is `Edit|Write|NotebookEdit` (recording still treats `MultiEdit` as an edit).
- "Claude never sees stderr from a hook that exits 0."

## Timeouts

- "`timeout` | no | Seconds before canceling." Unit: seconds.
- Default for command hooks: "a `command`, `http`, or `mcp_tool` hook can run for 600 seconds"; UserPromptSubmit defaults to 30 seconds.
- Pedals always write an explicit timeout: remind 10 s; run at session start 30 s; run after edits 60 s; run when Claude finishes 120 s.

## Stop re-entry

- "The `stop_hook_active` field is `true` when Claude Code is already continuing as a result of a stop hook."
- "Claude Code applies an 8-consecutive-continuation cap: after stop hooks have continued the turn eight times in a row, Claude Code overrides the next block and ends the turn. The count of consecutive continuations resets each time Claude calls a tool." So a loop that sends Claude back can run far longer than 8 rounds as long as Claude keeps calling tools.
- v1 decision: no pedal sends Claude back. Every `run` pedal's command is written as `<command> || exit 1`, so a command that happens to exit 2 (pytest uses 2 for an interrupted run) can't block the prompt, feed stderr to Claude, or keep Claude from stopping.

## Execution

- "The `command` string is passed to a shell: `sh -c` on macOS and Linux, Git Bash on Windows, or PowerShell when Git Bash isn't installed." Pedal commands are limited to plain words joined by `&&`, so they mean the same in sh, Git Bash and PowerShell 7.
- "When an event fires, its matching hooks run in parallel." Two pedals on one beat don't run in order.
- "Handlers run in the current directory with Claude Code's environment."

## Mailbox loop

- SessionStart input carries `source` (`startup`, `resume`, `clear`, `compact`, `fork`); the mailbox claims a new brief only on `startup` and `clear`.
- Stop input carries `last_assistant_message` and `stop_hook_active`. The reply is taken from `last_assistant_message`, not the transcript file, because the Stop hook can fire before the final message is written there. A Stop that is itself a stop-hook continuation is skipped.
- Plugin hooks named by `plugin.json`'s `hooks` field load alongside `hooks/hooks.json`, which holds the mod. `${CLAUDE_PLUGIN_ROOT}` points at the installed plugin, so the command survives updates.
