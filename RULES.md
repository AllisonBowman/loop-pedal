# Lint rule catalogue

Each rule names the Claude Code behavior it relies on. Sources are the official docs at code.claude.com (checked December 2026, Claude Code 2.1.341).

| ID | Severity | What it flags | Why it matters | Source |
|---|---|---|---|---|
| `broad` | high | Allow rules that admit any shell command or any interpreter: `Bash`, `Bash(*)`, `Bash(python *)`, `Bash(node *)` | Claude runs these without asking. Auto mode drops rules this broad on entry, so behavior differs between modes. | permissions; permission-modes |
| `risky` | warn | Allow rules for network, installs, deletes or secrets: `Bash(curl *)`, bare `Edit`, `Read(./.env)` | These are pre-approved, so they're never seen when you walk away. | permissions |
| `shadow` | info | The same rule in allow and in deny or ask | Deny and ask win in every layer, so the allow never takes effect. | permissions: evaluation order |
| `param` | warn | `Bash(command:…)` and other rules on a tool's main field | Claude Code ignores these with a startup warning, because a compound command could bypass them. | permissions: Match by input parameter |
| `mcpspec` | warn | MCP rules with parentheses: `mcp__github(create_issue)` | They don't match any call. Claude Code skips them. | permissions: MCP; confirmed by Claude Code's own startup warning |
| `anchor` | info | `Read(/etc/x)` written as if absolute | A single `/` anchors at the project, not the disk. Use `//`. | permissions: Where a pattern anchors |
| `event` | warn | Hook under an unknown event name (for example `SessionStrat`) | Claude Code skips it. Event names are case-sensitive. | hooks: event list |
| `matcher` | info | A matcher on `Stop`, `UserPromptSubmit` or `SessionEnd` | Those events ignore matchers, so the hook runs every time. | hooks: Matcher syntax |
| `mcpmatch` | warn | Hook matcher that is a bare MCP server name: `mcp__memory` | It matches nothing. Use `mcp__memory__.*`. | hooks: Matcher syntax |
| `if` | warn | `if` on an event that doesn't evaluate it | A hook with `if` set doesn't run at all on those events. | hooks: handler fields |
| `slow` | info | Gate hooks (PreToolUse or PermissionRequest) with a timeout over 120 s | The tool call stalls, and a timed-out gate lets the call through unless `onFailure: "block"` is set. | hooks: timeouts |
| `missing` | high | A hook whose script file doesn't exist | It fails every time. On a gate event the failure is skipped, so whatever it guarded goes through. | hooks: exit codes |
| `dup` | warn | The same hook in two layers | Hooks merge instead of overriding, so it runs twice. | hooks: Where hooks can be defined |
| `stack` | info | Several gate hooks on the same tool from different layers | All of them run and the strictest answer wins. This is the usual source of "why is this blocked?" when an old hook meets a new workflow. | hooks; permissions: precedence |
| `disable-all-hooks` | warn | `disableAllHooks: true` in effect | Every hook on the board is off, except managed ones. | hooks: Disabling hooks |
| `mode` | info | `defaultMode: auto` or `bypassPermissions` in project or local files | Ignored there. Only user or managed settings can set them. | settings: A value you set is ignored |
| `bypass` | high | Sessions start in `bypassPermissions` | Skips every check, including writes to `.git` and `.claude`. Anthropic recommends it only in containers or VMs. | permissions: modes |
| `drift:fnhooks` | info | `CLAUDE_CODE_ENABLE_FUNCTION_HOOKS` still set | Ignored since 2.1.287, so setting it to 0 no longer turns mods off. | mods overview |
| `drift:rc` | info | `remoteControlAtStartup: true` in project or local files | Those files can only switch auto-connect off. | settings: Exceptions to managed settings precedence |
| `env` | high | `ANTHROPIC_BASE_URL`, `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `NODE_OPTIONS` or `BASH_ENV` under `env` in project or local files | A cloned repository can route your traffic and key through its own server, or load code into every command. CVE-2025-59536 and CVE-2026-21852 used this route. | settings: env; Check Point disclosures |
| `mcpall` | warn | `enableAllProjectMcpServers: true` in project or local files | Any server added to `.mcp.json` starts without your approval. | MCP: project scope |
| `sandboxex` | info | `sandbox.excludedCommands` in project or local files | Those commands run outside the one hard boundary Claude Code has. | sandboxing |
| `profile-missing` | high | A Breadboard profile is on but some of its rules are gone from `settings.local.json` | Something (an edit, the agent, another tool) removed them, so the profile's protection is quietly incomplete. Reported by the mod, not `lint()`. | Breadboard |

## Adding a rule

Rules live in `lint()` in `hooks/engine.ts`. Each one needs a test in `tests/engine.test.ts`, a row here, and the docs section it relies on. If Claude Code changes the behavior, the rule should say which version changed it.
