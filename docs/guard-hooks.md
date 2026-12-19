# How the guard hooks into each harness

`bin/guard` is Alphonse's tool-call guard. `bin/tick install <harness>` registers it as a hook that runs before each tool call, so it blocks what the policy forbids even when the harness's own prompts are skipped. This page lists the facts from each harness's hook docs that the guard depends on, and where the guard has gaps. The vendor docs are the source of truth: Claude Code's [hooks reference](https://code.claude.com/docs/en/hooks) and Kiro's [hooks](https://kiro.dev/docs/hooks.md) and [hook types](https://kiro.dev/docs/hooks/types.md) pages.

## What `tick install` registers

|                       | Claude Code                                     | Kiro                                          |
| --------------------- | ----------------------------------------------- | --------------------------------------------- |
| Where                 | `.claude/settings.local.json`                   | `.kiro/agents/alphonse*.json`, inline `hooks` |
| Event                 | `PreToolUse`                                    | `preToolUse`                                  |
| Matcher               | `Bash\|Write\|Edit\|MultiEdit\|NotebookEdit`    | `*`                                           |
| Command               | shell form: `bun '<guard>' '<rules>'`           | the same                                      |
| Blocks with           | exit 2, with the reason on stderr               | the same                                      |
| Per-stage write scope | none: every stage uses the orchestrator's rules | one rules file per write area                 |
| Other hooks           | `SessionStart` runs `tick setup claude`         | none                                          |

## Claude Code facts the guard depends on

From Claude Code's [hooks reference](https://code.claude.com/docs/en/hooks). Versions are Claude Code versions.

- **Exit 2 blocks a `PreToolUse` call** and gives Claude the stderr. Even a JSON `"allow"` can't undo an exit 2.
- **A hook that fails doesn't block unless `onFailure` says so.** A hook that can't start (missing `bun`, wrong path), exits with a code other than 0 or 2, or times out lets the call through, unless the hook sets `"onFailure": "block"` (2.1.295+). The default timeout for a command hook is 600 seconds.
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

1. **PowerShell commands skip the guard.** The matcher leaves out `PowerShell`, `SHELL_TOOLS` in `bin/guard` leaves it out, and `bin/tick` writes no `PowerShell(...)` permission rules. A headless `claude -p` pass still denies unlisted PowerShell calls, because nobody can answer the prompt. An interactive session in auto or bypass mode runs them with no check at all. Stage agents can't call PowerShell (`CLAUDE_TOOLS` leaves it out), but the orchestrator can. Fixing this takes more than adding the name: the guard's command splitter reads bash syntax, so either check PowerShell commands against that parser deliberately or block the PowerShell tool outright. Kiro's `execute_pwsh` has the same gap (item 1 under [Gaps on Kiro](#gaps-on-kiro)).
2. **The guard lets calls through when it can't run.** The hook doesn't set `onFailure`. If `bun` isn't on PATH, or the hook times out, the call goes ahead. Add `"onFailure": "block"`, which 2.1.317 supports. Switching to exec form (`"command": "python", "args": [guard, rules]`) would also remove the shell quoting.
3. **Stage agents on Claude Code have no write scope.** Kiro stage agents get a guard rules file per write area. Claude stage agents share the orchestrator's guard. The event carries `agent_type`, so the guard could choose the write area from the `alphonse-<stage>` name. Subagent frontmatter hooks aren't an option here, because they don't run under `-p` in a folder nobody trusted interactively.
4. **Commands injected by skills skip the guard.** `PreSkillShellCommand` closes this, but it needs 2.1.332. Older versions show an "Unknown hook event" warning dialog in every interactive session, so add it only once the minimum version is 2.1.332. No skill in this repo injects commands today, but stage agents load skills from other repos.
5. **The `SessionStart` hook uses bash syntax** (`ALPHONSE_ROOT=... bun ... > /dev/null`). Without Git Bash it runs in PowerShell and fails. The failure doesn't block anything, so the policy just isn't refreshed.

## Kiro facts the guard depends on

From Kiro's hooks pages. Alphonse runs Kiro as `kiro-cli chat --v3`, so these are CLI V3 facts.

- **The guard is an inline hook** in each `.kiro/agents/alphonse*.json` profile, under `hooks.preToolUse`. Kiro turns hooks on when a session starts. There is no registration step.
- **Exit 2 blocks a `preToolUse` call** and gives the agent the stderr. Exit 0, 1 or any other code lets the call through. The guard uses exit 2 only, which works in every CLI version.
- **`"matcher": "*"` sends every tool call to the guard.** The guard reads `tool_name`, `tool_input` and `cwd` from the event on stdin.
- **The shell tool is `execute_bash` on macOS and Linux and `execute_pwsh` on Windows.** Writes come through `fs_write`, `fs_append`, `str_replace` and `delete_file`. MCP tools arrive as `mcp_<server>_<tool>`.
- **Global hooks in `~/.kiro/hooks/` run in every workspace**, next to the guard. When several hooks decide, a `deny` or an exit 2 from any of them wins. From CLI 3.4.0, a hook's `updatedInput` replaces the whole `tool_input`.
- **A command hook times out after 60 seconds** by default.

## Gaps on Kiro

Checked against the generated Kiro config. Nothing here is fixed yet.

1. **Windows shell calls skip the guard.** `bin/guard` checks shell commands only for tool names in `SHELL_TOOLS` (`execute_bash`, `Bash`, `bash`). Kiro on Windows calls its shell tool `execute_pwsh`. The guard treats that as an unknown tool and exits 0, so it allows the call, which contradicts the guard's "fails closed" promise.
2. **MCP tools pass unchecked.** `mcp_*` calls aren't shell or write tools, so the guard allows them. The profiles' `tools` lists leave MCP out today, but nothing in the guard enforces that.
3. **Hook key spelling.** The generated profiles use `"preToolUse"`. Standalone hook files need PascalCase (`PreToolUse`). Check Kiro's [agent configuration reference](https://kiro.dev/docs/custom-agents/configuration-reference.md#hooks-field) to confirm whether `preToolUse` is the legacy inline form.
4. **A global hook can change the input after the guard checked it.** A user's `~/.kiro/hooks/` `PreToolUse` hook that returns `updatedInput` runs alongside the guard, and the guard never sees the new input. Kiro's permission rules still check it, but `--trust-all-tools` skips their `ask` rules.
5. **Timeout behaviour is undocumented.** Kiro's docs don't say whether a timed-out `PreToolUse` hook blocks the call or allows it.
6. **`tools: ["grep", "glob"]`.** `KIRO_TOOLS` in `src/tick/files/agents.ts` lists `grep` and `glob`, which aren't V3 tool IDs or matcher tags. Check that Kiro still resolves them.
