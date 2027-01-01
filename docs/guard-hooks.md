# How the guard hooks into each harness

`bin/guard` is Alphonse's tool-call guard. `bin/tick install <harness>` registers it as a hook that runs before each tool call, so it blocks what the policy forbids even when the harness's own prompts are skipped. This page lists the facts from each harness's hook docs that the guard depends on, and where the guard has gaps. The vendor docs are the source of truth: Claude Code's [hooks reference](https://code.claude.com/docs/en/hooks), OpenCode's [plugins](https://opencode.ai/docs/plugins/) and [server plugins](https://opencode.ai/docs/build/plugins/server/) pages, and Kiro's [hooks](https://kiro.dev/docs/hooks.md) and [hook types](https://kiro.dev/docs/hooks/types.md) pages.

## What `tick install` registers

|                         | Claude Code                                                          | OpenCode                                                                                                | Kiro                                                               |
| ----------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Where                   | `.claude/settings.local.json`                                        | `.opencode/plugins/alphonse-guard.js`, discovered from the project `.opencode/plugins` folder           | `.kiro/agents/alphonse*.json`, inline `hooks`                      |
| Event                   | `PreToolUse`                                                         | `tool.hook("execute.before")`                                                                           | `preToolUse`                                                       |
| Matcher                 | `Bash\|PowerShell\|Write\|Edit\|MultiEdit\|NotebookEdit`             | none: every tool call reaches the plugin; the guard checks shell and write tools                        | `*`                                                                |
| Command                 | shell form: `bun '<guard>' '<rules>'`                                | `spawnSync("bun", [<guard>, <rules>])` with `{ tool_name, tool_input, cwd }` on stdin                   | the same                                                           |
| Blocks with             | exit 2, with the reason on stderr                                    | throws an `Error` carrying the guard's stderr (or the fail-closed message), which rejects the tool call | the same                                                           |
| Hook fails or times out | blocks, through `"onFailure": "block"` (2.1.295+)                    | blocks: a missing `bun` or non-zero exit throws; the plugin sets no timeout                             | undocumented (see [Gaps on Kiro](#gaps-on-kiro))                   |
| Per-stage write scope   | `agent_writes` in the rules file, chosen by the event's `agent_type` | not in the guard rules: each generated stage agent's ordered `edit` permissions apply its write scope   | one rules file per write area                                      |
| Other hooks             | `SessionStart` runs `tick setup claude`                              | `session.hook("context")` and `("compaction")` add the open jobs from `job handoff`; they never block   | orchestrator `agentSpawn` runs `tick setup kiro` and `job handoff` |

## OpenCode plugin and tool names

- **Registration.** OpenCode discovers direct `.js` and `.ts` files in every `.opencode/plugins/` directory, so the generated `.opencode/plugins/alphonse-guard.js` loads without an entry in `opencode.jsonc` ([Plugins](https://opencode.ai/docs/plugins/)). It exports `{ id: "alphonse.guard", setup(ctx) }` and uses `ctx.location.directory` as the guard's `cwd`.
- **Before every tool call.** `ctx.tool.hook("execute.before", (event) => ...)` builds `{ tool_name: event.tool, tool_input: event.input ?? {}, cwd }` and runs `bun <guard.ts> <guard.json>` with that JSON on stdin. Any exit other than 0 throws `new Error(stderr || "blocked by the alphonse policy: the guard did not run")`, blocking the call.
- **Tool inputs the guard maps.** OpenCode's shell tool is `shell`; its write tools are `write`, `edit` and `patch`. The guard reads a write path from `path`, `file_path`, `filePath` or `notebook_path`, and reads patch text's `*** Add/Update/Delete File` and `Move to` paths from `patchText`. A write tool whose target path it cannot see is blocked.
- **Unknown and MCP tools.** Any tool the guard does not handle (`read`, `glob`, `grep`, `subagent`, `webfetch`, `websearch`, `generate_image`, `skill`, `question`, and MCP actions named `<server>_<tool>`) passes the guard. OpenCode's ordered `permissions` and `policies` restrict the rest: the generated top-level `permissions` carry the shell allow/ask/deny rules and `edit` allow plus `NO_WRITE` denies; each stage agent appends its `edit` scope, denies `subagent` then allows `alphonse-explore`, and denies `webfetch`, `websearch` and `generate_image`; `alphonse-explore` denies `edit`, `shell`, `subagent` and those web actions. The project `policies` deny `mcp.use` for `*`, though broader OpenCode configuration can override a project policy ([policy precedence](https://opencode.ai/docs/policies/#precedence); see [MCP](mcp.md#where-mcp-is-turned-off)).
- **Fail closed.** A missing `bun`, a guard crash or any non-zero exit makes the hook throw, so OpenCode rejects the call. An empty stderr still yields the fixed fallback message. The plugin sets no timeout; the guard itself stops its own `git` calls after 3 seconds and blocks (`GIT_TIMEOUT_MS` in `bin/guard-lib/git.ts`).
- **Handoff hooks.** At setup, and again on compaction, the plugin runs `bun bin/job handoff` and pushes its stdout into the system context through the `context` and `compaction` session hooks. A failed handoff adds nothing and never blocks. Inside a stage pass (`ALPHONSE_STAGE` is set) the handoff is empty and `tick setup` changes nothing, on every harness.

## What an agent is told

An agent learns the shell policy from three places, the same on Claude Code, OpenCode and Kiro:

1. **Before it starts.** `nodes/rules.md` has a "Shell rules" section with what runs, what is refused and what to do instead. It is in every stage prompt. `src/tick/test/shell-rules.test.ts` runs each command it names through the guard on all three CLIs, so the text and the policy cannot drift apart.
2. **The project's own commands.** `projectCommandsPrompt` in `src/tick/core/policy.ts` adds the `allow`, `checks` and `coverage.command` entries of `config.json` to every stage prompt.
3. **When a command is refused.** The message lists every refused part of the command at once, each with the allowed alternative from `bin/guard-lib/instead.ts`, then says to report BLOCKED when there is none.

## Git in another folder

Alphonse's agents start in the project root and work in a job's worktree. The guard lets them read git there with `git -C <dir>` and one of the commands in `bin/guard-lib/folder-git.ts` (`status`, `diff`, `log`, `show` and the like). It drops the `-C <dir>` and judges what is left by the rules for plain git, so a flag that is refused without `-C` is refused with it. Every other `git -C` is refused, whatever the rules say.

Each CLI also checks its own permission rules, so the read must pass there too:

| CLI         | What lets the read through                                                                                                                                           |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code | The guard hook answers `permissionDecision: "allow"` (`bin/guard-lib/approve.ts`), switched on by `approves_folder_reads` in the rules file. There is no allow rule. |
| OpenCode    | `git -C * <read>` allow rules from `shellPolicy` in `src/tick/core/policy.ts`. Its plugin can refuse a call but not approve one.                                     |
| Kiro        | The same allow rules. A hook approval has not been tried there.                                                                                                      |

The allow rules are globs and match more loosely than the guard, which has the last word. Claude Code warns about them at startup, because the `*` also matches options such as `-c core.fsmonitor=<script>`. The hook leaves the decision to Claude Code when the command also holds a `cd`, a `mkdir`, an expansion or a redirect to a file.

The ways to reach the worktree, tried on Claude Code 2.1:

| Command                             | `claude -p` pass         | Subagent                                 |
| ----------------------------------- | ------------------------ | ---------------------------------------- |
| `git -C <dir> status`               | runs                     | runs                                     |
| `cd <dir> && git status`            | refused by Claude Code   | refused by Claude Code                   |
| `cd <dir>`, then `git status` alone | runs, the folder is kept | runs in the project root, the wrong repo |

## How the guard reads a redirect

A redirect target and a `mkdir` folder are checked as writes. After a leading `cd <dir> &&` on a folder that exists, they resolve inside that folder. After any other `cd`, which may fail or run in a subshell, they must be allowed from both the starting folder and the new one. A `>` inside quotes is text, unless the command holds a backslash, a backtick, `$(`, `#`, a heredoc or a newline: quotes cannot be paired with certainty there, so every `>` counts as a redirect.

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

Fixed: PowerShell calls reach the guard, which blocks them, because its command splitter reads bash syntax. The hook sets `"onFailure": "block"`, so a guard that times out or cannot start blocks the call on Claude Code 2.1.295 or later. An older version has no such field, so there a timeout still lets the call through. Each stage agent has the write scope of its stage: the guard reads `agent_type` from the event and looks it up in `agent_writes`. The orchestrator is not an `alphonse-<stage>` agent, so it keeps the shared rules.

Still open:

1. **Commands injected by skills skip the guard.** `PreSkillShellCommand` closes this, but it needs 2.1.332. Older versions show an "Unknown hook event" warning dialog in every interactive session, so add it only once the minimum version is 2.1.332. No skill in this repo injects commands today, but stage agents load skills from other repos.
2. **The `SessionStart` hook uses bash syntax** (`ALPHONSE_ROOT=... bun ... > /dev/null`). Without Git Bash it runs in PowerShell and fails. The failure doesn't block anything, so the policy isn't refreshed.

## Kiro facts the guard depends on

From Kiro's hooks pages. Alphonse runs Kiro as `kiro-cli chat --v3`, so these are CLI V3 facts.

- **The guard is an inline hook** in each `.kiro/agents/alphonse*.json` profile, under `hooks.preToolUse`. Kiro turns hooks on when a session starts. There is no registration step.
- **Exit 2 blocks a `preToolUse` call** and gives the agent the stderr. Exit 0, 1 or any other code lets the call through. The guard uses exit 2 only, which works in every CLI version.
- **`"matcher": "*"` sends every tool call to the guard.** The guard reads `tool_name`, `tool_input` and `cwd` from the event on stdin.
- **The shell tool is `execute_bash` on macOS and Linux and `execute_pwsh` on Windows.** Writes come through `fs_write`, `fs_append`, `str_replace` and `delete_file`. MCP tools arrive as `mcp_<server>_<tool>`.
- **Global hooks in `~/.kiro/hooks/` run in every workspace**, next to the guard. When several hooks decide, a `deny` or an exit 2 from any of them wins. From CLI 3.4.0, a hook's `updatedInput` replaces the whole `tool_input`.
- **A command hook times out after 60 seconds** by default.

## Gaps on Kiro

Fixed: `execute_pwsh` calls are blocked, for the same reason as PowerShell on Claude Code.

Checked against the generated Kiro config. Still open:

1. **MCP tools pass unchecked.** `mcp_*` calls aren't shell or write tools, so the guard allows them. The profiles' `tools` lists leave MCP out today, but nothing in the guard enforces that.
2. **Hook key spelling.** The generated profiles use `"preToolUse"`. Standalone hook files need PascalCase (`PreToolUse`). Check Kiro's [agent configuration reference](https://kiro.dev/docs/custom-agents/configuration-reference.md#hooks-field) to confirm whether `preToolUse` is the legacy inline form.
3. **A global hook can change the input after the guard checked it.** A user's `~/.kiro/hooks/` `PreToolUse` hook that returns `updatedInput` runs alongside the guard, and the guard never sees the new input. Kiro's permission rules still check it, but `--trust-all-tools` skips their `ask` rules.
4. **Timeout behaviour is undocumented.** Kiro's docs don't say whether a timed-out `PreToolUse` hook blocks the call or allows it. To stay clear of the 60-second limit, the guard stops any `git` it runs after 3 seconds and blocks the call (`GIT_TIMEOUT_MS` in `bin/guard-lib/git.ts`). That limit covers all three CLIs.
5. **`tools: ["grep", "glob"]`.** `KIRO_TOOLS` in `src/tick/files/agents.ts` lists `grep` and `glob`, which aren't V3 tool IDs or matcher tags. Check that Kiro still resolves them.
