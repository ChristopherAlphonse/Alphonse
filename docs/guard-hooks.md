# How the guard hooks into Kiro

`bin/guard` is Alphonse's tool-call guard. `bin/tick install kiro` registers it as a hook that runs before each tool call, so it blocks what the policy forbids even when Kiro's own prompts are skipped. This page lists the facts from Kiro's hook docs that the guard depends on, and where the guard has gaps. The vendor docs are the source of truth: Kiro's [hooks](https://kiro.dev/docs/hooks.md) and [hook types](https://kiro.dev/docs/hooks/types.md) pages.

## What `tick install` registers

| Setting               | Value                                         |
| --------------------- | --------------------------------------------- |
| Where                 | `.kiro/agents/alphonse*.json`, inline `hooks` |
| Event                 | `preToolUse`                                  |
| Matcher               | `*`                                           |
| Command               | shell form: `bun '<guard>' '<rules>'`         |
| Blocks with           | exit 2, with the reason on stderr             |
| Per-stage write scope | one rules file per write area                 |
| Other hooks           | none                                          |

## Kiro facts the guard depends on

From Kiro's hooks pages. Alphonse runs Kiro as `kiro-cli chat --v3`, so these are CLI V3 facts.

- **The guard is an inline hook** in each `.kiro/agents/alphonse*.json` profile, under `hooks.preToolUse`. Kiro turns hooks on when a session starts. There is no registration step.
- **Exit 2 blocks a `preToolUse` call** and gives the agent the stderr. Exit 0, 1 or any other code lets the call through. The guard uses exit 2 only, which works in every CLI version.
- **`"matcher": "*"` sends every tool call to the guard.** The guard reads `tool_name`, `tool_input` and `cwd` from the event on stdin.
- **The shell tool is `shell`, with the aliases `execute_bash` and `execute_cmd`; the file write tool is `write`, with the aliases `fs_write` and `fsWrite`** ([built-in tools](https://kiro.dev/docs/reference/built-in-tools/)). Kiro's hook examples also match `execute_pwsh`, `fs_append`, `str_replace` and `delete_file` ([agent configuration reference](https://kiro.dev/docs/custom-agents/configuration-reference/)). The guard checks every one of these names. MCP tools arrive as `mcp_<server>_<tool>`.
- **Global hooks in `~/.kiro/hooks/` run in every workspace**, next to the guard. When several hooks decide, a `deny` or an exit 2 from any of them wins. From CLI 3.4.0, a hook's `updatedInput` replaces the whole `tool_input`.
- **A command hook times out after 60 seconds** by default.

## Gaps on Kiro

Checked against the generated Kiro config. Nothing here is fixed yet.

1. **MCP tools pass unchecked.** `mcp_*` calls aren't shell or write tools, so the guard allows them. The profiles' `tools` lists leave MCP out today, but nothing in the guard enforces that.
2. **Hook key spelling.** The generated profiles use `"preToolUse"`. Standalone hook files need PascalCase (`PreToolUse`). Check Kiro's [agent configuration reference](https://kiro.dev/docs/custom-agents/configuration-reference.md#hooks-field) to confirm whether `preToolUse` is the legacy inline form.
3. **A global hook can change the input after the guard checked it.** A user's `~/.kiro/hooks/` `PreToolUse` hook that returns `updatedInput` runs alongside the guard, and the guard never sees the new input. Kiro's permission rules still check it, but `--trust-all-tools` skips their `ask` rules.
4. **Timeout behaviour is undocumented.** Kiro's docs don't say whether a timed-out `PreToolUse` hook blocks the call or allows it.
5. **`tools: ["grep", "glob"]`.** `KIRO_TOOLS` in `src/tick/files/agents.ts` lists `grep` and `glob`, which aren't V3 tool IDs or matcher tags. Check that Kiro still resolves them.
