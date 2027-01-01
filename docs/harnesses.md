# Harnesses

Alphonse runs its agents through one of three harnesses. The project's `harness` in `.planning/alphonse/config.json` picks it. PATH is never read, and `tick` refuses a harness that differs from the config.

| Harness    | Command a pass runs                                                         | Policy files `tick setup` writes                                                                                                                                                                                                                                      |
| ---------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `claude`   | `claude -p --agent alphonse-<stage> <prompt>`                               | `.claude/settings.local.json` (merged; original kept as `.alphonse-backup`), `.claude/hooks/alphonse-guard.ts` and `.json`, `alphonse-status.ts`, `alphonse-managed.json`, `guard-lib/*.ts`, `.claude/agents/alphonse-<stage>.md` per stage and `alphonse-explore.md` |
| `opencode` | `opencode run --standalone --format json --agent alphonse-<stage> <prompt>` | `opencode.jsonc` (permissions, stage agents, policies), `.opencode/guard/alphonse-guard.ts` and `.json`, `.opencode/guard/guard-lib/*.ts`, `.opencode/plugins/alphonse-guard.js`                                                                                      |
| `kiro`     | `kiro-cli chat --v3 --no-interactive --agent alphonse-<stage> <prompt>`     | `.kiro/agents/alphonse.json`, `alphonse-<stage>.json` per stage and `alphonse-explore.json`, `.kiro/hooks/alphonse-guard*.json` and `.ts`, `.kiro/hooks/guard-lib/*.ts`                                                                                               |

The source of each generated file, the merge and backup rules, and the restore steps are in [Configuration reference](config-reference.md#policy-files). `.kiro/settings/cli.json` is not written by install: each Kiro pass writes it while auto-compact is on.

## Auto-compact

`compact_at` (default 50) and `auto_compact` in `.planning/alphonse/config.json` apply to every harness the same way. Each pass applies them through the harness's own setting, from the adapters in `src/tick/run/compaction.ts`. To support a new harness, add one adapter there.

| Harness    | How `compact_at` reaches the CLI                                                                                                                                                                                                       | What it is a percentage of                                                          |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `claude`   | `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` in the pass's environment                                                                                                                                                                            | The window the pass sets in `CLAUDE_CODE_AUTO_COMPACT_WINDOW`, from the table below |
| `kiro`     | `compaction.autoCompactionThreshold` in the project's `.kiro/settings/cli.json` (V3 only)                                                                                                                                              | The model's own context window. No window is set                                    |
| `opencode` | `compaction.buffer` in the pass's `OPENCODE_CONFIG_CONTENT`: the share of the window to keep free, so `compact_at` 50 is `"50%"` and 65 is `"35%"`. A config you already pass in that variable is kept, with these keys merged over it | The model's own context window. No window is set                                    |

Only Claude needs a window. Without one, Claude Code takes it from your personal settings or from a default that differs by model, so the same `compact_at` would compact at different points on different machines. The window depends on the model tier the pass runs at (`src/tick/core/compact-window.ts`):

| Tier the pass runs at                                            | Window         |
| ---------------------------------------------------------------- | -------------- |
| `small`, and the permission check                                | 200,000 tokens |
| `mid`, `large`                                                   | 640,000 tokens |
| Not known: a `stage_command`, or a stage with no generated agent | 640,000 tokens |

- A repair pass moved to a larger model gets that model's tier.
- A pass whose tier is not known gets the large window because Claude Code [caps the window at the model's own](https://code.claude.com/docs/en/model-config#set-the-auto-compact-window). Too large is safe; too small would compact a large model early.
- `stage_compact_window` replaces the window for every Claude pass, whatever its tier. It does nothing on Kiro and OpenCode.
- The Claude `alphonse-explore` agent also has `autoCompactWindow: 200000` in its file, because a subagent shares the environment of the pass that started it. It uses [the lowest](https://code.claude.com/docs/en/sub-agents#subagent-auto-compact-window) of that value, the pass's window and its model's own. This needs Claude Code 2.1.312 or later: before that, the field had no effect while the variable was set.
- A pass drops both variables when it inherits them from your shell, also when `auto_compact` is off.

## Prompt cache lifetime

A pass works without a break and then ends, so it gains nothing from a cache that outlives a five-minute pause. `src/tick/run/prompt-cache.ts` sets the lifetime for each pass.

| Harness    | What a pass uses                                                                                                                                                                                                                                                                     |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `claude`   | `CLAUDE_CODE_PROMPT_CACHE_TTL=5m`. On a Claude subscription, Claude Code [otherwise uses one hour](https://code.claude.com/docs/en/prompt-caching#which-ttl-each-request-gets), which costs 2 times the input price to write instead of 1.25 times. A value you set yourself is kept |
| `opencode` | Nothing set: OpenCode sends no lifetime unless you configure one, and Anthropic's own default is [five minutes](https://opencode.ai/docs/models/#cache-lifetime)                                                                                                                     |
| `kiro`     | Nothing set: we know of no Kiro setting for it                                                                                                                                                                                                                                       |

## Step limits

Five agents only read and write one report, so each has a most number of model turns: `explore`, `report` and `ship` 30, `scope` and `build-review` 40 (`src/tick/core/steps.ts`). It is a stop for an agent that runs away, not a target. Stages that write code or a whole review have none, because a cut-off loses their work; `pass_timeout` still ends one that hangs.

| Harness    | The generated agent    | A `tick loop` pass                                                                                                                                                           |
| ---------- | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `claude`   | `maxTurns` frontmatter | `--max-turns`                                                                                                                                                                |
| `opencode` | `steps`                | The stage agent's own `steps`. The pass makes that agent `primary` through `OPENCODE_CONFIG_CONTENT`; elsewhere it stays a `subagent`, so it does not fill your agent picker |
| `kiro`     | None                   | None: Kiro documents no step or turn limit, for an agent or for a run                                                                                                        |

A `stage_command` of your own gets no Claude flag; add one to the command. On OpenCode it gets the limit as `steps` on the `build` agent, which `opencode run` uses unless the project sets another `default_agent`.

## Project skills

`stage_skills` in `config.json` attaches a project's own skills to a stage ([config reference](config-reference.md)). It works the same on every harness, because Alphonse writes each skill's name, summary and path into the stage prompt itself instead of using a CLI's skill loader. The agent opens the file only when it fits the files it touches.

## Skill list

Claude Code and OpenCode show an agent the name and description of every skill installed on the machine. That costs thousands of tokens at the start of each pass, and makes a pass depend on what a person has installed. So a stage agent gets the list only when it may have to load a skill by name (`needsSkillTool` in `src/tick/files/stages.ts`): `shape`, `build`, `review`, `ship` and a stage with a custom brief. Every other stage has its main skill in its prompt, and gets any other skill Alphonse ships by path.

| Harness    | How the other stages go without the list                                                 |
| ---------- | ---------------------------------------------------------------------------------------- |
| `claude`   | `Skill` is not in the stage agent's `tools`                                              |
| `opencode` | The `skill` permission is denied                                                         |
| `kiro`     | Nothing is set. Kiro's docs disagree on whether an agent with its own file gets the list |

A user note or standing rule that names a skill should give its path, or use `stage_skills`, because most stages cannot load it by name.

## Prompt cache

A stage prompt opens with text that is the same for every job at that stage: the run rules, `nodes/rules.md`, the stage hint, the stage's `on_demand` rules and the user's standing rules. The job's own details (lessons, notes, stack, reviewers) come last, after `For this job:`, so a provider's prompt cache can reuse everything before them. `job queue` prints the two parts as separate columns. `src/tick/test/run.test.ts` fails if two jobs at one stage stop sharing that prefix.

| Harness    | Cache hit rate on the board                                                         |
| ---------- | ----------------------------------------------------------------------------------- |
| `claude`   | Shown per run: cache reads over all input, from the run's `modelUsage` totals       |
| `opencode` | Shown per run, from the `tokens.cache` counts of each `step_finish` event           |
| `kiro`     | Not shown: its stream-json output reports credits, not tokens, so there is no count |

## The handoff and setup at session start

A session you start yourself opens with the handoff, a summary of the open jobs from `job handoff`. A pass does not get it, because it works on one job and its prompt names that job. `tick` marks every pass with `ALPHONSE_STAGE`: the stage's name, or `probe` for the permission check. While it is set, `job handoff` prints nothing and `tick setup` changes nothing.

| Harness    | Your own session                                                                                | A pass                                                                                                                                              |
| ---------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `claude`   | `SessionStart` hooks run `tick setup` and `job handoff`                                         | The same hooks run and do nothing                                                                                                                   |
| `opencode` | The plugin adds the handoff to the context and to each compaction. It does not run `tick setup` | The plugin adds nothing                                                                                                                             |
| `kiro`     | `agentSpawn` hooks of the `alphonse` agent run both. No other agent has them                    | A stage agent has no such hooks. The permission check, and a stage with no generated agent, run as the `alphonse` agent, where the hooks do nothing |

- Board chat is your own session, not a pass.
- If you run `tick setup` yourself in a shell that has the variable, it says why it was skipped.
- On OpenCode, the plugin sees the pass's environment only when the pass has its own server, so every pass runs with `--standalone`. Without it, a pass would use OpenCode's background service when one is running, which ignores the pass's compaction, step limit and stage too.

## Memory

| Harness    | What Alphonse does about persistent memory                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kiro`     | `tick doctor` reports `memory.mode`. Kiro refuses it per project, so only the user's global setting can turn it off. A pass relies on the job files alone. |
| `claude`   | Not read or set by Alphonse. A pass relies on `CLAUDE.md` and the job files.                                                                               |
| `opencode` | Not read or set by Alphonse. A pass relies on the job files alone.                                                                                         |

## What the policy does

The baseline shell rules (deny, ask, allow) live in `policy/`, one file per harness in its own format: `claude.json`, `opencode.policy.jsonc` and `kiro.json`. `tick` reads them when it installs the policy for a project.

- A guard hook runs before every tool call and blocks what the policy forbids, even where the harness's own permission modes would let it through: force pushes, hook bypasses, writes to protected paths, reaching into another job's worktree or pulling in its branch (`bin/guard-lib/peers.ts`), and others. All three harnesses run the same guard code; OpenCode loads it through `.opencode/plugins/alphonse-guard.js`.
- Each stage agent loses the tools its stage does not need: web fetch, web search, image generation on OpenCode, and every subagent but the read-only `alphonse-explore` (`Agent(alphonse-explore)` on Claude Code, `subagent` permissions `*` deny then `alphonse-explore` allow on OpenCode, `subagent/alphonse-explore` on Kiro).
- Each stage names a model tier (`large`, `mid`, `small`) that maps to that harness's models. Claude Code uses opus, sonnet and haiku. See [Models and effort](models.md).
- The Claude Code settings file is merged, not replaced: your own rules, hooks and keys stay, and the original is kept as `settings.local.json.alphonse-backup`. It is not committed.

## Kiro memory

Set `"kiro_memory": "disabled" | "read_only" | "read_write"` in `.planning/alphonse/config.json`. `tick install kiro` then runs `kiro-cli settings memory.mode <value>` and `kiro-cli settings memory.reflection false`. Kiro refuses these per project, so the write is user-level and applies to every new Kiro session on the machine. Without the key, install changes nothing and `tick doctor kiro` expects `disabled`. Reflection stays off so memory is not updated automatically after each turn. Claude Code and OpenCode have no equivalent setting.

## Installing and checking

```sh
bin/tick setup            # write what is missing, replace only stamped files
bin/tick check            # list files that are missing or differ
bin/tick print            # print what would be written, without writing
```

Files Alphonse wrote carry a stamp (`alphonse-gen v1 sha256:...`). `install` always brings its files to the latest. A file of that name it did not write is replaced too, after its text is saved beside it as `<file>.alphonse-backup`. To keep your own changes, copy them back from the backup and merge them by hand.

Generated files, `.planning/` and `.worktrees/` go in `.git/info/exclude`, so `git status` stays clean.

## Sandbox

Every pass, on every harness, runs inside the same operating-system sandbox (`src/job/sandbox.ts`). What differs per CLI is listed in [Agent sandbox](sandbox.md#what-each-cli-needs).

| Harness    | Hosts it may reach besides the forge and npm | Change to its command |
| ---------- | -------------------------------------------- | --------------------- |
| `claude`   | `api.anthropic.com`                          | None                  |
| `opencode` | `opencode.ai`, `*.opencode.ai`, `models.dev` | `run --standalone`    |
| `kiro`     | The CLI hosts on Kiro's firewall page        | None                  |

## Doctor

`bin/tick doctor [harness]` checks the CLI is on PATH, the policy files match `tick print`, the agent sandbox refuses a write to the checkout, and, for `kiro`, that `kiro-cli chat` still offers `--v3`, that you are signed in, and that `memory.mode` is off or unset. Each failure prints the one command that fixes it. Kiro refuses `memory.mode` and `memory.reflection` per project (`kiro-cli settings --workspace` errors), so Alphonse reports it and cannot pin it. Claude and OpenCode get the PATH and policy checks only: neither has a login or memory check that Alphonse reads.

## Switching harness

Change `harness` in `config.json`, then run `bin/tick setup`.

## Agent runs

Every agent Alphonse starts (stage passes, the startup probe, board chat, comment posting) writes its CLI's event stream to `.planning/alphonse/runs/<start>-<pid>.jsonl`. The first line names the source, harness, job, stage, pid and cwd, and the last line has the exit code. The newest 200 files are kept. `.planning/alphonse/alphonse.db` (SQLite, through `bun:sqlite`) records which board session each run belongs to: a fresh board start opens a new session (a restart that replaces a running board does not), and the Sessions view lists only the current session's runs and any run still going. `POST /api/sessions/clear` deletes the log files of every earlier session; `GET /api/sessions` lists the sessions with their run counts and how many earlier run logs a clear would delete; the Sessions drawer offers that clear as a button. The event stream stays in the file because a stage pass hands the CLI the file itself as its stdout, so the agent keeps writing if tick dies. After a stage pass, tick still prints the agent's final answer to stdout, so `loop.log` reads as it did before.

`src/job/runs.ts` turns each CLI's events into one transcript shape: events (`text`, `tool`, `result`, `error`, each tagged with its agent) plus a worker list with each subagent's label, status (`live`, `done`, `failed`) and tokens. An unchanged run file is not parsed twice. The board's Sessions view reads it through:

| Route             | Returns                                                           |
| ----------------- | ----------------------------------------------------------------- |
| `/api/runs?job=`  | the newest 60 run summaries, for one job when `job` is given      |
| `/api/run?id=`    | one run with its events and workers                               |
| `/api/tick-log`   | the last 400 lines of `loop.log`                                  |
| `/api/audit?job=` | the last 300 `audit.log` entries, for one job when `job` is given |

|                                           | Claude                                                                                                                                                                                                                                                   | OpenCode                                                                                                                                              | Kiro                                                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Stage flags                               | `-p --output-format stream-json --verbose`                                                                                                                                                                                                               | `run --format json`                                                                                                                                   | `chat --v3 --output-format stream-json` (implies `--no-interactive`)                                          |
| Text, tool calls, tool results            | yes                                                                                                                                                                                                                                                      | yes                                                                                                                                                   | yes (ACP `agent_message_chunk`, `tool_call`, `tool_call_update`)                                              |
| Workers (subagents)                       | from `task_started`, with status from `task_updated` and `task_notification`. Steps the stream leaves out are read from `$CLAUDE_CONFIG_DIR` (default `~/.claude`) `/projects/<cwd, non-alphanumerics as "-">/<session>/subagents/agent-<task_id>.jsonl` | listed by the child session id in the subagent tool's metadata. Its steps are not streamed (checked on opencode 2.4.5), so the worker shows no events | not separated: kiro streams no subagent id                                                                    |
| Tokens (in, cache read, cache write, out) | the `result` event's `modelUsage`; while running, stream usage counted once per message. Per worker from its own messages                                                                                                                                | the sum of each `step_finish`; reasoning counts as out                                                                                                | not reported: kiro streams credits and context percent only. The run summary carries the credits as `credits` |
| Cost                                      | the `result` event's `total_cost_usd`                                                                                                                                                                                                                    | the sum of each `step_finish` `cost`, main session only: a subagent's steps are not streamed                                                          | the credits, as above                                                                                         |
| Requests, first and peak context          | the main agent's messages, counted once per message id                                                                                                                                                                                                   | the main session's `step_finish` events                                                                                                               | not reported                                                                                                  |
| Compactions                               | the main agent's `compact_boundary` events. A subagent's are not streamed, so that figure stays empty                                                                                                                                                    | not reported: no event is printed (checked on 2.5.1)                                                                                                  | completed `compaction_update` events                                                                          |
| Subagents' share of the cost              | not reported: cost is split by model, not by agent                                                                                                                                                                                                       | only if the stream holds a subagent's steps                                                                                                           | not reported                                                                                                  |
| Chat instructions                         | `--append-system-prompt`, every turn                                                                                                                                                                                                                     | in the first message; again after a change, a failed turn, a board restart or a suspected compaction (a smaller request)                              | in the first message; again after a change, a failed turn, a board restart or a `compaction_update`           |
| Board chat                                | stream-json                                                                                                                                                                                                                                              | JSON events: main-session `text`, `error` and `step_finish`; plain text when no JSON event is present                                                 | stream-json                                                                                                   |

A custom `stage_command` is recorded as plain text, one event per line. Kiro comment posting runs without `--output-format`, so it is recorded as plain text as well. A worker with no status event of its own ends as its run did.

`src/job/test/runs-contract.test.ts` holds the same comparison as one test table: each behaviour (tool call and result pairing, failed tools, final text, run errors, tokens, credits, model, subagents, compaction) has a stream fixture for every CLI and one shared expectation. A CLI that lacks a behaviour carries its reason in the table, and the test checks that the behaviour stays absent for it, so a behaviour cannot be added for one CLI only.
