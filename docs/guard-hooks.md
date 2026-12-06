# How the guard hooks into each harness

`bin/guard` is Alphonse's tool-call guard. `bin/tick install <harness>` registers it as a hook that runs before each tool call, so it blocks what the policy forbids even when the harness's own prompts are skipped. This page lists what each harness's hook docs mean for the guard and where the guard has gaps. The vendor docs live next to it:

- [Claude Code hooks reference](claude-hooks.md), the full page
- [Kiro hooks reference](kiro-hooks.md), shortened, with its own open questions at the end

## What `tick install` registers

|                       | Claude Code                                     | Kiro                                          |
| --------------------- | ----------------------------------------------- | --------------------------------------------- |
| Where                 | `.claude/settings.local.json`                   | `.kiro/agents/alphonse*.json`, inline `hooks` |
| Event                 | `PreToolUse`                                    | `preToolUse`                                  |
| Matcher               | `Bash\|Write\|Edit\|MultiEdit\|NotebookEdit`    | `*`                                           |
| Command               | shell form: `python '<guard>' '<rules>'`        | the same                                      |
| Blocks with           | exit 2, with the reason on stderr               | the same                                      |
| Per-stage write scope | none: every stage uses the orchestrator's rules | one rules file per write area                 |
| Other hooks           | `SessionStart` runs `tick setup claude`         | none                                          |

## Claude Code facts the guard depends on

From [claude-hooks.md](claude-hooks.md). Versions are Claude Code versions.

- **Exit 2 blocks a `PreToolUse` call** and gives Claude the stderr. Even a JSON `"allow"` can't undo an exit 2.
- **A hook that fails doesn't block unless `onFailure` says so.** A hook that can't start (missing `python`, wrong path), exits with a code other than 0 or 2, or times out lets the call through, unless the hook sets `"onFailure": "block"` (2.1.295+). The default timeout for a command hook is 600 seconds.
- **A matcher made only of letters, digits, `_`, `-`, spaces, `,` and `|` matches exact tool names.** Anything else is an unanchored JavaScript regex. `*`, `""` or no matcher matches every tool.
- **On Windows, shell commands may never come through `Bash`.** Where the PowerShell tool is enabled, Claude uses it as the main shell. Without Git Bash, the Bash tool isn't registered at all. The docs say to match `Bash|PowerShell`.
- **A `Bash` matcher also runs for Monitor commands** (2.1.314+). A deny works there.
- **Settings-file hooks also run inside subagents.** The event then carries `agent_id` and `agent_type`, which is the subagent's `name`, such as `alphonse-build`.
- **Frontmatter hooks in a project subagent don't run under `-p`** unless the folder was trusted interactively. Hooks in settings files do run under `-p`.
- **`tool_input.file_path` is always absolute.** On Windows it uses backslashes. The guard already turns `os.sep` into `/`.
- **Some shell commands never fire `PreToolUse`:** commands a skill injects with `` !`cmd` ``, which need `PreSkillShellCommand` (2.1.332+), and files pulled in with `@` mentions.
- **When several `PreToolUse` hooks return decisions, `deny` wins.** Hooks run in parallel, and `updatedInput` from another hook replaces the input the guard checked. Permission rules then check the new input.
- **In `-p` with no permission host, a call that would prompt is denied** unless a `PermissionRequest` hook approves it.
- **Shell-form hooks run in Git Bash on Windows**, or in PowerShell when Git Bash isn't installed. Exec form (`command` plus `args`) uses no shell.

## Gaps on Claude Code

Checked against `bin/tick` and `bin/guard` on this branch, with Claude Code 2.1.317 and Git Bash installed. Nothing here is fixed yet.

1. **PowerShell commands skip the guard.** The matcher leaves out `PowerShell`, `SHELL_TOOLS` in `bin/guard` leaves it out, and `bin/tick` writes no `PowerShell(...)` permission rules. A headless `claude -p` pass still denies unlisted PowerShell calls, because nobody can answer the prompt. An interactive session in auto or bypass mode runs them with no check at all. Stage agents can't call PowerShell (`CLAUDE_TOOLS` leaves it out), but the orchestrator can. Fixing this takes more than adding the name: the guard's command splitter reads bash syntax, so either check PowerShell commands against that parser deliberately or block the PowerShell tool outright. Kiro's `execute_pwsh` has the same gap ([kiro-hooks.md](kiro-hooks.md) question 1).
2. **The guard lets calls through when it can't run.** The hook doesn't set `onFailure`. If `python` isn't on PATH, or the hook times out, the call goes ahead. Add `"onFailure": "block"`, which 2.1.317 supports. Switching to exec form (`"command": "python", "args": [guard, rules]`) would also remove the shell quoting.
3. **Stage agents on Claude Code have no write scope.** Kiro stage agents get a guard rules file per write area. Claude stage agents share the orchestrator's guard. The event carries `agent_type`, so the guard could choose the write area from the `alphonse-<stage>` name. Subagent frontmatter hooks aren't an option here, because they don't run under `-p` in a folder nobody trusted interactively.
4. **Commands injected by skills skip the guard.** `PreSkillShellCommand` closes this, but it needs 2.1.332. Older versions show an "Unknown hook event" warning dialog in every interactive session, so add it only once the minimum version is 2.1.332. No skill in this repo injects commands today, but stage agents load skills from other repos.
5. **The `SessionStart` hook uses bash syntax** (`ALPHONSE_ROOT=... python ... > /dev/null`). Without Git Bash it runs in PowerShell and fails. The failure doesn't block anything, so the policy just isn't refreshed.
