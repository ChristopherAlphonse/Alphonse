# Kiro hooks reference

What Alphonse needs to know about Kiro hooks, condensed from Kiro's [Hooks](https://kiro.dev/docs/hooks.md) and [hook types](https://kiro.dev/docs/hooks/types.md) pages. `bin/tick install kiro` writes the hooks described here. Kiro's docs are the source of truth. Check them when something here looks stale.

## Where hooks live

- **Workspace hook files** go in `.kiro/hooks/*.json`. Any filename works, and one file can hold several hooks.
- **Global hook files (CLI V3)** go in `~/.kiro/hooks/` and run in every workspace, alongside the workspace's own hooks.
- **Inline hooks** go in an agent profile's `hooks` field. Alphonse uses inline hooks in `.kiro/agents/alphonse*.json`. Inline hooks come in a current form and a legacy form. See Kiro's [agent configuration reference](https://kiro.dev/docs/custom-agents/configuration-reference.md#hooks-field).
- **Web:** hooks set under **Agent Config > Hooks** also apply to cloud sessions started from the IDE or CLI. They reach local sessions only with Configuration Sync turned on.
- Hooks turn on when a session starts. There's no separate registration step.
- Alphonse runs Kiro as `kiro-cli chat --v3`, so the **CLI V3** column below is the one that matters.

Upgrading: the `.kiro/hooks/*.json` format arrived in IDE 1.0 and CLI V3. In CLI 2.x, `/upgrade-agent` converts the old object-form hooks into a list inside the profile. See [CLI V3 hooks migration](https://kiro.dev/docs/cli/v3/hooks-migration.md).

## Hook file format

```json
{
  "version": "v1",
  "hooks": [
    {
      "name": "Lint on save",
      "trigger": "PostFileSave",
      "matcher": "\\.(ts|tsx)$",
      "action": { "type": "command", "command": "npx eslint --fix" },
      "timeout": 60,
      "enabled": true
    }
  ]
}
```

| Field                                |  Required   | Meaning                                                                                                                                    |
| ------------------------------------ | :---------: | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `version`                            |     Yes     | Always `"v1"` for now                                                                                                                      |
| `hooks[].name`                       |     Yes     | A readable name for the hook                                                                                                               |
| `hooks[].description`                |     No      | Only for people reading the file                                                                                                           |
| `hooks[].trigger`                    |     Yes     | The event that runs the hook, in PascalCase (`PreToolUse`, `Stop`, `PostFileSave`, …)                                                      |
| `hooks[].matcher`                    |     No      | Tool events: a tool selector or a regex against the tool ID. File events: a regex against the file path. Leave it out to match everything. |
| `hooks[].action.type`                |     Yes     | `"command"` runs a shell command. `"agent"` adds a prompt to the conversation.                                                             |
| `hooks[].action.command` / `.prompt` | One of them | `command` goes with `type: "command"`, `prompt` with `type: "agent"`                                                                       |
| `hooks[].timeout`                    |     No      | Seconds a command may run. Default 60. `0` means no limit. Ignored for agent actions.                                                      |
| `hooks[].enabled`                    |     No      | `false` turns the hook off without deleting it                                                                                             |
| `hooks[].confirm`                    |     No      | `Stop` command hooks only: ask the user before the command runs (see below)                                                                |

A **command action** runs in the project root and gets the event as JSON on STDIN. An **agent action** adds its prompt to the current conversation.

### Confirmation prompts (`Stop` only)

```json
"confirm": {
  "question": "Submit this session's results?",
  "confirmCommand": "./confirm-options.sh",
  "options": [
    { "id": "submit", "label": "Yes, submit", "run": true },
    { "id": "dismiss", "label": "Not this time", "run": false }
  ]
}
```

Each option's `run` flag decides whether the hook's command runs when that option is picked. `confirmCommand` is optional and runs before the prompt shows. Its STDOUT JSON can skip the prompt (and the hook) for this turn, or replace the question and options. If `confirmCommand` exits non-zero, times out or prints bad JSON, Kiro uses the fixed `question` and `options` instead.

## Triggers

| Trigger                     | IDE |     CLI     | Web | Notes                                                    |
| --------------------------- | :-: | :---------: | :-: | -------------------------------------------------------- |
| Prompt Submit               |  ✓  |      ✓      |  ✓  | Can't block a prompt in the CLI                          |
| Agent Stop                  |  ✓  |      ✓      |  ✓  | Can ask the agent to keep working                        |
| Subagent Stop               |  —  |     V3      |  —  | Runs when an `invoke_sub_agent` subagent finishes a turn |
| Session Start               |  ✓  |     V3      |  ✓  | `AgentSpawn` and `agentSpawn` also work as names         |
| Session End                 |  —  |     V3      |  —  | Output is never read                                     |
| Pre Compaction              |  ✓  |  V3 3.1.0+  |  —  | Exit 2 cancels the compaction                            |
| Post Compaction             |  ✓  |  V3 3.1.0+  |  —  | Gets `summary` and `summary_path`                        |
| Pre Tool Use                |  ✓  |      ✓      |  ✓  | **The one Alphonse's guard uses**                        |
| Permission Request          |  ✓  |  V3 3.4.0+  |  —  | Answers a prompt that would otherwise wait for a person  |
| Post Tool Use               |  ✓  |      ✓      |  ✓  | The tool has already run                                 |
| File Create / Save / Delete |  ✓  |     V3      |  —  | Fire only on the agent's changes                         |
| Pre / Post Task Execution   |  ✓  |     V3      |  —  | Spec tasks                                               |
| Manual                      |  —  | Listed only |  ✓  | V3 lists these hooks but can't run them                  |

## Exit codes

| Trigger                     | 0                                                                        | 1                                                               | 2                                   | Other                |
| --------------------------- | ------------------------------------------------------------------------ | --------------------------------------------------------------- | ----------------------------------- | -------------------- |
| Pre Tool Use                | Allow (or a JSON decision on STDOUT)                                     | Warn, allow                                                     | **Block, STDERR goes to the agent** | Warn, allow          |
| Permission Request          | Uses the JSON decision; with no valid decision, shows the prompt         | Prompt                                                          | Deny                                | Prompt               |
| Post Tool Use               | OK                                                                       | Warn                                                            | Warn                                | Warn                 |
| Prompt Submit               | STDOUT goes into the agent's context                                     | CLI: the prompt is still sent, and the output goes to the agent | same                                | same                 |
| Agent Stop                  | Done, unless STDOUT has `decision: "block"`, which starts another turn   | Start another turn                                              | Done, output dropped                | Done, output dropped |
| Session Start / Agent Spawn | STDOUT goes into the agent's context                                     | Warn                                                            | Warn                                | Warn                 |
| Pre Compaction              | Compaction goes ahead (CLI: STDOUT goes into context, up to 3,000 chars) | —                                                               | Cancel compaction                   | —                    |

For Agent Stop, `"block"` means "keep working". It doesn't block anything.

In CLI 3.6 and later, hook output over 3,000 characters is saved to a file. The agent gets the first part of the output and the file's path.

## Pre Tool Use event

```json
{
  "hook_event_name": "PreToolUse",
  "cwd": "/current/working/directory",
  "session_id": "abc123-def456-789",
  "tool_name": "mcp_postgres_query",
  "tool_input": { "sql": "SELECT * FROM orders LIMIT 10;" }
}
```

`bin/guard` reads `tool_name`, `tool_input` and `cwd`.

### Structured decision (CLI 3.4.0+)

A hook that exits 0 can print a JSON decision on STDOUT:

```json
{
  "hookSpecificOutput": {
    "permissionDecision": "deny",
    "permissionDecisionReason": "…",
    "updatedInput": {}
  }
}
```

- `permissionDecision` is `allow`, `ask` or `deny`. `allow` skips only the prompt this one call would have shown. It never overrides a policy `deny`, a protected path or an organization prompt.
- `updatedInput` replaces the whole `tool_input`. It isn't merged.
- When several hooks run, `deny` or exit 2 from any of them wins. `ask` beats `allow`.
- Plain text, malformed JSON or an unknown value isn't a decision. Then the exit code alone decides.

The guard uses exit 2 only, which works in every CLI version.

## Tool IDs and matchers

- Built-in V3 IDs include `read_file`, `grep_search`, `execute_bash` (macOS and Linux) and **`execute_pwsh` (Windows)**. The write family is `fs_write`, `fs_append`, `str_replace` and `delete_file`.
- MCP tools show up in events as `mcp_<server>_<tool>` (lowercased and sanitized), not as `@server/tool`.
- A matcher with no regex metacharacters is a **selector**. It matches a tool ID or tag, and `*` and `?` work as wildcards. Tags: `read`, `write`, `shell`, `web`, `subagent`, `spec`, `context`, `@builtin`, `@mcp`, `@powers`, `@<server>`, `@<server>/<tool>`. The `shell` selector covers both `execute_bash` and `execute_pwsh`.
- A selector also runs as an unanchored regex, so `read` matches any ID that contains `read`.
- A matcher that has metacharacters is only a regex. Anchor it with `^…$` for an exact match.
- V3 doesn't expand CLI 2.x names. `fs_read` and `grep` aren't V3 IDs or tags. See [hooks migration](https://kiro.dev/docs/cli/v3/hooks-migration.md#migrate-tool-matchers).
- Stop and compaction hooks take no matcher.

Alphonse uses `"matcher": "*"`, so the guard sees every tool call.

## Permission Request (CLI 3.4.0+)

This hook runs after policy is checked and just before a prompt would show. It doesn't run when policy already decided the call, or when a Pre Tool Use hook allowed it. The answer goes on STDOUT:

```json
{"hookSpecificOutput": {"decision": {"behavior": "allow"}}}
{"hookSpecificOutput": {"decision": {"behavior": "deny", "message": "…"}}}
```

It can't override a policy `deny`, change the tool's input, or answer protected-path, organization or admin prompts. Each answer covers one call and is never saved as a rule.

## Open questions for Alphonse

These came from checking the generated Kiro config against this page. None is fixed yet.

1. **Windows shell calls skip the guard.** `bin/guard` checks shell commands only for tool names in `SHELL_TOOLS` (`execute_bash`, `Bash`, `bash`). Kiro on Windows calls its shell tool `execute_pwsh`. The guard treats that as an unknown tool and exits 0, so it allows the call. That contradicts the guard's own "fails closed" promise.
2. **MCP tools pass unchecked.** `mcp_*` calls aren't shell or write tools, so the guard allows them. The agent profile's `tools` list doesn't include MCP today, but nothing in the guard enforces that.
3. **Hook key spelling.** The generated profile uses `"preToolUse"`. Standalone hook files require PascalCase triggers (`PreToolUse`), and Kiro lists camelCase aliases for only some triggers. Inline profile hooks have their own format, so check the [configuration reference](https://kiro.dev/docs/custom-agents/configuration-reference.md#hooks-field) to see whether `preToolUse` is the legacy inline form.
4. **Global hooks run next to the guard.** In CLI V3, a user's `~/.kiro/hooks/` loads in every workspace. A global `PreToolUse` hook that runs after the guard could return `updatedInput`, and the guard would never see the new input. Kiro's permission rules still check the new input, but `--trust-all-tools` skips their `ask` rules. A deny from any hook still wins, so a global hook can't simply undo a block. Check the order hooks run in before relying on the guard alone.
5. **Timeout.** Command hooks time out after 60 seconds by default. The guard is fast, but Kiro's docs don't say whether a timed-out `PreToolUse` hook blocks the call or allows it.
6. **`tools: ["grep", "glob"]`.** `grep` isn't a V3 tool ID or tag for matchers. This page doesn't cover the profile's `tools` field, so check whether these names still resolve.
