# Data and state

All Alphonse project state lives inside your project, mainly in `.planning/`, with worktrees in `.worktrees/`, as JSON files, an append-only audit log and one SQLite database. Setup also writes a few entries in your home folder. This page lists every file, who writes it and what it holds, then explains how sensitive that data is and what leaves the machine.

## Project state

| Path                                                           | Format                  | Written by            | Contents                                                                                                                                                     |
| -------------------------------------------------------------- | ----------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `.planning/alphonse/config.json`                               | JSON                    | User, setup           | Harness, checks, limits and other settings. Every key is in [Configuration reference](config-reference.md#configjson).                                       |
| `.planning/alphonse/jobs/<id>/job.json`                        | JSON                    | `bin/job` only        | Stage, round, round limit, approvals (with spec SHA-256), branch, worktree, commit, notes, briefs, reviewers, stack, progress, activity                      |
| `.planning/alphonse/jobs/<id>/stalled.json`                    | JSON                    | Loop                  | Why a job made no progress: stage, reason, time, and the `job.json` hash it applies to. Ignored once `job.json` changes                                      |
| `.planning/alphonse/jobs/<id>/refused.json`                    | JSON                    | Loop                  | Why the job could not move on after its last pass, for the next pass to read. Same fields and expiry as `stalled.json`                                       |
| `.planning/alphonse/jobs/<id>/*.md`                            | Markdown + header       | Stage agents, gate    | `spec.md`, `tasks.md`, `round-N/checks.md`, `round-N/repair.md`, `pr-body.md`, `report.md`, `comments.md`, `posted.md`, `uat.md`, `lessons.md`, `blocked.md` |
| `.planning/alphonse/audit.log`                                 | JSON lines, append-only | Engine, board         | One object per state change: `ts`, `actor` (human, agent or tick), `action`, `job`, `detail`                                                                 |
| `.planning/alphonse/audit.seal`                                | JSON                    | Engine                | Device, inode and byte length of `audit.log` at the last append                                                                                              |
| `.planning/alphonse/human.sha256`, `chat.sha256`               | Hex, mode `0600`        | Board at start        | SHA-256 of the board's per-run human key and chat key                                                                                                        |
| `.planning/alphonse/alphonse.db`                               | SQLite (WAL)            | Board, loop           | Tables `sessions(id, started)`, `runs(id, session, job)` and `usage`, one row per finished run. See [Usage rows](#usage-rows)                                |
| `.planning/alphonse/runs/*.jsonl`                              | JSON lines              | Agent CLIs            | Event streams of every pass, probe, chat turn and posting run; the newest 200 are kept                                                                       |
| `.planning/alphonse/run/agent.lock`                            | Lock file               | Tick loop, board chat | One agent at a time per project                                                                                                                              |
| `.planning/alphonse/run/<pid>.json`                            | JSON                    | Agent runner          | Process group of a running pass, read by `job cleanup`; deleted on exit                                                                                      |
| `.planning/alphonse/run/auth-<harness>.block`                  | Text                    | Board chat            | Present after a refused login; delete it after signing in                                                                                                    |
| `.planning/alphonse/job.lock`, `owners.lock`, `tick-loop.lock` | Lock files              | Engine, loop          | State lock, owners lock, one loop per project                                                                                                                |
| `.planning/alphonse/tick-loop.pid`                             | JSON                    | Loop                  | The loop's PID and start time, read by `tick stop`                                                                                                           |
| `.planning/alphonse/owners.json`                               | JSON                    | Board, loop           | Agent session processes that own the loop and board                                                                                                          |
| `.planning/alphonse/probe.json`                                | JSON                    | Loop                  | Last CLI version per harness that passed the probe                                                                                                           |
| `.planning/alphonse/pipeline.json`                             | JSON                    | Board (apply)         | Per-project stage order and custom stages                                                                                                                    |
| `.planning/alphonse/pipeline-proposal.json`                    | JSON, mode `0600`       | Engine, board chat    | Pending pipeline change with its base state                                                                                                                  |
| `.planning/alphonse/standing.md`                               | Markdown list           | Board chat            | Standing rules added to every prompt                                                                                                                         |
| `.planning/alphonse/handoff.md`                                | Markdown                | `job handoff`         | Short summary of open jobs for a new agent session (max 4,000 characters)                                                                                    |
| `.planning/alphonse/act-until`                                 | Text, mode `0600`       | `job act on`          | Act-mode expiry timestamp, when set                                                                                                                          |
| `.planning/alphonse/sync.log`                                  | JSON lines              | Board                 | Last sync runs and their output                                                                                                                              |
| `.planning/alphonse/worktrees.log`                             | JSON lines              | Board                 | Worktree removals and refusals                                                                                                                               |
| `.planning/alphonse/archive/<id>/`                             | Folder                  | Board, `job prune`    | Archived finished job folders                                                                                                                                |
| `.planning/alphonse-board/chat.jsonl`                          | JSON lines, mode `0600` | Board                 | Chat history (last 200 turns; trimmed past 1 MB)                                                                                                             |
| `.planning/alphonse-board/watch.json`, `watch.lock`            | JSON, lock              | Board lifecycle       | Running board's PID, port and link; one board start at a time                                                                                                |
| `.worktrees/<id>/`                                             | git worktree            | Engine                | The job's branch (`feature/<TICKET>`), or a detached head for reviews                                                                                        |

## Usage rows

`settleRuns` in `src/job/runs.ts` is the only code that writes the `usage` table. It saves one row when a run ends, and the row stays after the run's log is deleted. A run whose loop died is saved the next time `job cost` runs or old logs are cleaned up. An `interrupted` row is saved again while its log exists, because the agent may have written more.

**Old rows.** A row whose `harness` is empty was saved before the columns from `harness` down existed. Its `input` already includes cache writes, and its newer columns stay empty. They are never estimated. Do not use an empty `cache_write` to find old rows, because Kiro rows have one too. `input + coalesce(cache_write, 0)` means the same on every row.

**Runs without a job.** A probe or a project chat has an empty `job`. Job totals and `job cost` leave it out.

| Column                          | Contents                                                                                                                                                                                      |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run`, `job`, `stage`, `model`  | The log's file name without `.jsonl`, the job id, the stage (or the source when there is none) and the model. OpenCode and Kiro runs name no model                                            |
| `input`, `cached`, `output`     | Tokens of the whole run, subagents included. `cached` is cache reads. They cannot be empty, so they are 0 when the CLI reports no tokens, as on Kiro; `cache_write` is then empty             |
| `credits`, `cost`               | The CLI's own figure: credits from Kiro, US dollars from Claude Code and OpenCode                                                                                                             |
| `harness`, `source`             | The CLI, and what started the run: `stage`, `probe`, `chat` or `post`                                                                                                                         |
| `cache_write`                   | Cache write tokens of the whole run, not part of `input`. Empty when the CLI reported no tokens                                                                                               |
| `requests`                      | Requests the main agent made. Subagent requests are not counted                                                                                                                               |
| `first_context`, `peak_context` | The main agent's first and largest request: input, cache reads and cache writes together                                                                                                      |
| `compactions`                   | The main agent's compactions. Empty on OpenCode, which streams none. Kiro does not separate subagents, so its count may include theirs                                                        |
| `sub_compactions`               | Subagent compactions that the stream showed. Empty when it showed none, because Claude Code compacts subagents without reporting it in the stream                                             |
| `sub_cost`                      | The part of `cost` that subagents spent. Only OpenCode can report it, when it streams a subagent's steps. Claude Code prices by model, and the main agent and a subagent can use the same one |
| `duration_ms`                   | Time from the run's start to its end, accurate to about a second. Empty when nothing recorded the end                                                                                         |
| `exit`, `outcome`               | The exit code, and `done` (0), `timed-out` (124), `failed` (any other code) or `interrupted` (stopped before its CLI finished, so there is no exit code)                                      |

An `interrupted` row holds the tokens seen so far and an empty `cost`. On Claude Code its `output` is too low, because the stream gives early output counts and only the final event corrects them.

## Home folder and harness files

| Path                                                               | Written by              | Contents                                                                                                                           |
| ------------------------------------------------------------------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `.claude/settings.local.json` and other `.claude/` generated files | `tick install claude`   | Merged Claude policy, guard hook, status hook, stage agents. Original saved once as `.claude/settings.local.json.alphonse-backup`. |
| `opencode.jsonc`, `.opencode/`                                     | `tick install opencode` | OpenCode policy, guard files and plugin                                                                                            |
| `.kiro/agents/`, `.kiro/hooks/`                                    | `tick install kiro`     | Kiro agents and guard hooks                                                                                                        |
| `.git/info/exclude`                                                | `tick install`          | Ignore entries for generated files, `.planning/` and `.worktrees/`                                                                 |
| `~/.local/bin/alphonse-stop`                                       | `tick alias`            | Symlink to the stop command                                                                                                        |
| `~/.zshenv`                                                        | `tick alias`, zsh only  | One PATH line ending in `# added by alphonse tick setup`                                                                           |
| `~/.cache/browse/` (`BROWSE_STATE`)                                | Browser bridge          | `bridge.token`, `browser.key` (pairing key), `bridge.pid`, mode `0600`                                                             |
| `~/.claude/projects/…`                                             | Claude Code             | Claude transcripts; Alphonse reads them for subagent steps in Sessions                                                             |
| Chrome profile storage                                             | Extension               | Agent rules and the last 200 activity lines (never typed text)                                                                     |

`.kiro/settings/cli.json` is written by each Kiro pass while auto-compact is on, not by `tick install`.

The exact generated file list is in [Configuration reference](config-reference.md#policy-files).

**Data classification.** Alphonse stores source code, prompts, agent transcripts and review notes. It holds no customer data: `nodes/rules.md` forbids real customer names, emails, tokens or production identifiers in job files, fixtures, tests or commits. Agent transcripts may still contain whatever the agent read from the repository, so `runs/` and `chat.jsonl` should be treated as sensitive as the source code itself.

**Data leaving the machine.** Only through (a) the agent CLI, to its model provider, under that provider's terms, (b) `git push` and `gh`/`glab` calls that you or an agent trigger, (c) **Post comments**, which sends comments to GitLab through Kiro, and (d) the browser tool's normal web traffic in tabs you grant. Alphonse itself has no telemetry and no outbound calls. See [Alphonse Bot](bot.md#what-leaves-your-machine) for what the chat bar sends.
