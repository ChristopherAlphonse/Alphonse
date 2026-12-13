# Harnesses

Alphonse runs its agents through one of three harnesses. The project's `harness` in `.planning/alphonse/config.json` picks it. PATH is never read, and `tick` refuses a harness that differs from the config.

| Harness    | Command a pass runs                                             | Policy files `tick setup` writes                                                                                                                                     |
| ---------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `claude`   | `claude -p <prompt>`                                            | `.claude/settings.local.json`, `.claude/hooks/alphonse-guard.ts` and `.json`, `.claude/hooks/alphonse-status.ts`, one `.claude/agents/alphonse-<stage>.md` per stage |
| `opencode` | `opencode run <prompt>`                                         | `opencode.jsonc`, `.opencode/guard/alphonse-guard.ts` and `.json`, `.opencode/plugins/alphonse-guard.js`                                                             |
| `kiro`     | `kiro-cli chat --v3 --no-interactive --agent alphonse <prompt>` | `.kiro/agents/alphonse.json`, `.kiro/hooks/alphonse-guard*.json` and `.ts`, and stage agents under `.kiro/agents/`                                                   |

## What the policy does

The baseline shell rules (deny, ask, allow) live in `policy/`, one file per harness in its own format: `claude.json`, `opencode.policy.jsonc` and `kiro.json`. `tick` reads them when it installs the policy for a project.

- A guard hook runs before every tool call and blocks what the policy forbids, even where the harness's own permission modes would let it through: force pushes, hook bypasses, writes to protected paths and others.
- Each stage agent loses the tools its stage does not need: subagents, web fetch and web search.
- Each stage names a model tier (`large`, `mid`, `small`) that maps to that harness's models. Claude Code uses opus, sonnet and haiku.
- The Claude Code settings file is merged, not replaced: your own rules, hooks and keys stay, and the original is kept as `settings.local.json.alphonse-backup`. It is not committed.

## Installing and checking

```sh
bin/tick setup            # write what is missing, replace only stamped files
bin/tick check            # list files that are missing or differ
bin/tick print            # print what would be written, without writing
```

Files Alphonse wrote carry a stamp (`alphonse-gen v1 sha256:...`). `install` always brings its files to the latest. A file of that name it did not write is replaced too, after its text is saved beside it as `<file>.alphonse-backup`. To keep your own changes, copy them back from the backup and merge them by hand.

Generated files go in `.git/info/exclude`, so `git status` stays clean.

## Switching harness

Change `harness` in `config.json`, then run `bin/tick setup`.

## Agent runs

Every agent Alphonse starts (stage passes, the startup probe, board chat, comment posting) writes its CLI's event stream to `.planning/alphonse/runs/<start>-<pid>.jsonl`. The first line names the source, harness, job and stage, and the last line has the exit code. The newest 200 files are kept. `src/job/runs.ts` turns each CLI's events into one transcript shape, which the board's Runs view shows (`/api/runs`, `/api/run?id=`). After a stage pass, tick still prints the agent's final answer to stdout, so `loop.log` reads as it did before.

|                                           | Claude                                                                                              | OpenCode                                                   | Kiro                                                                 |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------------------------------------- |
| Stage flags                               | `-p --output-format stream-json --verbose`                                                          | `run --format json`                                        | `chat --v3 --output-format stream-json` (implies `--no-interactive`) |
| Text, tool calls, tool results            | yes                                                                                                 | yes                                                        | yes (ACP `agent_message_chunk`, `tool_call`, `tool_call_update`)     |
| Subagents                                 | tagged by the Agent call's `parent_tool_use_id`                                                     | events from another `sessionID`, when the CLI streams them | not separated: kiro streams no subagent id                           |
| Tokens (in, cache read, cache write, out) | the `result` event's `modelUsage`; while running, the sum of stream usage, counted once per message | the sum of each `step_finish`; reasoning counts as out     | not reported: kiro streams credits and context percent only          |
| Board chat                                | stream-json                                                                                         | plain text: one text event per line                        | stream-json                                                          |

A custom `stage_command` is recorded as plain text, one event per line. Kiro comment posting runs without `--output-format`, so it is recorded as plain text as well.
