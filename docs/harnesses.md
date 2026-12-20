# Harness

Alphonse runs its agents through Kiro (`kiro-cli`), the only supported harness.

| Command a pass runs                                             | Policy files `tick setup` writes                                                                                                                                        |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kiro-cli chat --v3 --no-interactive --agent alphonse <prompt>` | `.kiro/agents/alphonse.json`, `alphonse-<stage>.json` per stage and `alphonse-explore.json`, `.kiro/hooks/alphonse-guard*.json` and `.ts`, `.kiro/hooks/guard-lib/*.ts` |

The source of each generated file and the restore steps are in [Configuration reference](config-reference.md#policy-files). `.kiro/settings/cli.json` is not written by install: each Kiro pass writes it while auto-compact is on.

## Auto-compact

`compact_at` (default 50) and `auto_compact` in `.planning/alphonse/config.json` reach Kiro as `compaction.autoCompactionThreshold` in the project's `.kiro/settings/cli.json` (V3 only), from the adapter in `src/tick/run/compaction.ts`.

## Prompt cache

A stage prompt opens with text that is the same for every job at that stage: the run rules, `nodes/rules.md`, the stage hint, the stage's `on_demand` rules and the user's standing rules. The job's own details (lessons, notes, stack, reviewers) come last, after `For this job:`, so a provider's prompt cache can reuse everything before them. `job queue` prints the two parts as separate columns. `src/tick/test/run.test.ts` fails if two jobs at one stage stop sharing that prefix.

The board shows no cache hit rate for Kiro: its stream-json output reports credits, not tokens, so there is no count.

## What the policy does

The baseline shell rules (deny, ask, allow) live in `policy/kiro.json`. `tick` reads them when it installs the policy for a project.

- A guard hook runs before every tool call and blocks what the policy forbids, even where Kiro's own permission modes would let it through: force pushes, hook bypasses, writes to protected paths, reaching into another job's worktree or pulling in its branch (`bin/guard-lib/peers.ts`), and others.
- Each stage agent loses the tools its stage does not need: subagents, web fetch and web search.
- Each stage names a model tier (`large`, `mid`, `small`) that maps to a Kiro model. See [Models and effort](models.md).

## Kiro memory

Set `"kiro_memory": "disabled" | "read_only" | "read_write"` in `.planning/alphonse/config.json`. `tick install kiro` then runs `kiro-cli settings memory.mode <value>` and `kiro-cli settings memory.reflection false`. Kiro refuses these per project, so the write is user-level and applies to every new Kiro session on the machine. Without the key, install changes nothing and `tick doctor kiro` expects `disabled`. Reflection stays off so memory is not updated automatically after each turn.

## Installing and checking

```sh
bin/tick setup            # write what is missing, replace only stamped files
bin/tick check            # list files that are missing or differ
bin/tick print            # print what would be written, without writing
```

Files Alphonse wrote carry a stamp (`alphonse-gen v1 sha256:...`). `install` always brings its files to the latest. A file of that name it did not write is replaced too, after its text is saved beside it as `<file>.alphonse-backup`. To keep your own changes, copy them back from the backup and merge them by hand.

Generated files, `.planning/` and `.worktrees/` go in `.git/info/exclude`, so `git status` stays clean.

## Doctor

`bin/tick doctor kiro` checks that `kiro-cli` is on PATH, that the policy files match `tick print`, that `kiro-cli chat` still offers `--v3`, that you are signed in, and that `memory.mode` is off or unset. Each failure prints the one command that fixes it. Kiro refuses `memory.mode` and `memory.reflection` per project (`kiro-cli settings --workspace` errors), so Alphonse reports it and cannot pin it.

## Agent runs

Every agent Alphonse starts (stage passes, the startup probe, board chat, comment posting) writes Kiro's event stream to `.planning/alphonse/runs/<start>-<pid>.jsonl`. The first line names the source, harness, job, stage and pid, and the last line has the exit code. The newest 200 files are kept. `.planning/alphonse/alphonse.db` (SQLite, through `bun:sqlite`) records which board session each run belongs to: a fresh board start opens a new session (a restart that replaces a running board does not), and the Sessions view lists only the current session's runs and any run still going. `POST /api/sessions/clear` deletes the log files of every earlier session; `GET /api/sessions` lists the sessions with their run counts and how many earlier run logs a clear would delete; the Sessions drawer offers that clear as a button. The event stream stays in the file because a stage pass hands the CLI the file itself as its stdout, so the agent keeps writing if tick dies. After a stage pass, tick still prints the agent's final answer to stdout, so `loop.log` reads as it did before.

`src/job/runs.ts` turns Kiro's events into one transcript shape: events (`text`, `tool`, `result`, `error`) plus the run's status and Kiro's `credits`. An unchanged run file is not parsed twice. The board's Sessions view reads it through:

| Route             | Returns                                                           |
| ----------------- | ----------------------------------------------------------------- |
| `/api/runs?job=`  | the newest 60 run summaries, for one job when `job` is given      |
| `/api/run?id=`    | one run with its events                                           |
| `/api/tick-log`   | the last 400 lines of `loop.log`                                  |
| `/api/audit?job=` | the last 300 `audit.log` entries, for one job when `job` is given |

| What the run log holds         | Kiro                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Stage flags                    | `chat --v3 --output-format stream-json` (implies `--no-interactive`)                                          |
| Text, tool calls, tool results | yes (ACP `agent_message_chunk`, `tool_call`, `tool_call_update`)                                              |
| Tokens                         | not reported: kiro streams credits and context percent only. The run summary carries the credits as `credits` |
| Board chat                     | stream-json                                                                                                   |

A custom `stage_command` is recorded as plain text, one event per line. Kiro comment posting runs without `--output-format`, so it is recorded as plain text as well.
