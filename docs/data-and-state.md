# Data and state

All Alphonse project state lives inside your project, mainly in `.planning/`, with worktrees in `.worktrees/`, as JSON files, an append-only audit log and one SQLite database. Setup also writes a few entries in your home folder. This page lists every file, who writes it and what it holds, then explains how sensitive that data is and what leaves the machine.

## Project state

| Path                                                           | Format                  | Written by            | Contents                                                                                                                                |
| -------------------------------------------------------------- | ----------------------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `.planning/alphonse/config.json`                               | JSON                    | User, setup           | Harness, checks, limits and other settings. Every key is in [Configuration reference](config-reference.md#configjson).                  |
| `.planning/alphonse/jobs/<id>/job.json`                        | JSON                    | `bin/job` only        | Stage, round, round limit, approvals (with spec SHA-256), branch, worktree, commit, notes, briefs, reviewers, stack, progress, activity |
| `.planning/alphonse/jobs/<id>/*.md`                            | Markdown + header       | Stage agents, gate    | `spec.md`, `tasks.md`, `round-N/checks.md`, `pr-body.md`, `report.md`, `comments.md`, `posted.md`, `uat.md`, `lessons.md`, `blocked.md` |
| `.planning/alphonse/audit.log`                                 | JSON lines, append-only | Engine, board         | One object per state change: `ts`, `actor` (human, agent or tick), `action`, `job`, `detail`                                            |
| `.planning/alphonse/audit.seal`                                | JSON                    | Engine                | Device, inode and byte length of `audit.log` at the last append                                                                         |
| `.planning/alphonse/human.sha256`, `chat.sha256`               | Hex, mode `0600`        | Board at start        | SHA-256 of the board's per-run human key and chat key                                                                                   |
| `.planning/alphonse/alphonse.db`                               | SQLite (WAL)            | Board                 | `sessions(id, started)`, `runs(id, session, job)`                                                                                       |
| `.planning/alphonse/runs/*.jsonl`                              | JSON lines              | Agent CLIs            | Event streams of every pass, probe, chat turn and posting run; the newest 200 are kept                                                  |
| `.planning/alphonse/run/agent.lock`                            | Lock file               | Tick loop, board chat | One agent at a time per project                                                                                                         |
| `.planning/alphonse/run/<pid>.json`                            | JSON                    | Agent runner          | Process group of a running pass, read by `job cleanup`; deleted on exit                                                                 |
| `.planning/alphonse/run/auth-<harness>.block`                  | Text                    | Board chat            | Present after a refused login; delete it after signing in                                                                               |
| `.planning/alphonse/job.lock`, `owners.lock`, `tick-loop.lock` | Lock files              | Engine, loop          | State lock, owners lock, one loop per project                                                                                           |
| `.planning/alphonse/tick-loop.pid`                             | JSON                    | Loop                  | The loop's PID and start time, read by `tick stop`                                                                                      |
| `.planning/alphonse/owners.json`                               | JSON                    | Board, loop           | Agent session processes that own the loop and board                                                                                     |
| `.planning/alphonse/probe.json`                                | JSON                    | Loop                  | Last Kiro version that passed the probe                                                                                                 |
| `.planning/alphonse/pipeline.json`                             | JSON                    | Board (apply)         | Per-project stage order and custom stages                                                                                               |
| `.planning/alphonse/pipeline-proposal.json`                    | JSON, mode `0600`       | Engine, board chat    | Pending pipeline change with its base state                                                                                             |
| `.planning/alphonse/standing.md`                               | Markdown list           | Board chat            | Standing rules added to every prompt                                                                                                    |
| `.planning/alphonse/handoff.md`                                | Markdown                | `job handoff`         | Short summary of open jobs for a new agent session (max 4,000 characters)                                                               |
| `.planning/alphonse/act-until`                                 | Text, mode `0600`       | `job act on`          | Act-mode expiry timestamp, when set                                                                                                     |
| `.planning/alphonse/kiro-session`                              | Text                    | Board chat (Kiro)     | The stored Kiro chat session id                                                                                                         |
| `.planning/alphonse/sync.log`                                  | JSON lines              | Board                 | Last sync runs and their output                                                                                                         |
| `.planning/alphonse/worktrees.log`                             | JSON lines              | Board                 | Worktree removals and refusals                                                                                                          |
| `.planning/alphonse/archive/<id>/`                             | Folder                  | Board, `job prune`    | Archived finished job folders                                                                                                           |
| `.planning/alphonse-board/chat.jsonl`                          | JSON lines, mode `0600` | Board                 | Chat history (last 200 turns; trimmed past 1 MB)                                                                                        |
| `.planning/alphonse-board/watch.json`, `watch.lock`            | JSON, lock              | Board lifecycle       | Running board's PID, port and link; one board start at a time                                                                           |
| `.worktrees/<id>/`                                             | git worktree            | Engine                | The job's branch (`feature/<TICKET>`), or a detached head for reviews                                                                   |

## Home folder and harness files

| Path                                | Written by             | Contents                                                               |
| ----------------------------------- | ---------------------- | ---------------------------------------------------------------------- |
| `.kiro/agents/`, `.kiro/hooks/`     | `tick install kiro`    | Kiro agents and guard hooks                                            |
| `.git/info/exclude`                 | `tick install`         | Ignore entries for generated files, `.planning/` and `.worktrees/`     |
| `~/.local/bin/alphonse-stop`        | `tick alias`           | Symlink to the stop command                                            |
| `~/.zshenv`                         | `tick alias`, zsh only | One PATH line ending in `# added by alphonse tick setup`               |
| `~/.cache/browse/` (`BROWSE_STATE`) | Browser bridge         | `bridge.token`, `browser.key` (pairing key), `bridge.pid`, mode `0600` |
| Chrome profile storage              | Extension              | Agent rules and the last 200 activity lines (never typed text)         |

`.kiro/settings/cli.json` is written by each Kiro pass while auto-compact is on, not by `tick install`.

The exact generated file list is in [Configuration reference](config-reference.md#policy-files).

**Data classification.** Alphonse stores source code, prompts, agent transcripts and review notes. It holds no customer data: `nodes/rules.md` forbids real customer names, emails, tokens or production identifiers in job files, fixtures, tests or commits. Agent transcripts may still contain whatever the agent read from the repository, so `runs/` and `chat.jsonl` should be treated as sensitive as the source code itself.

**Data leaving the machine.** Only through (a) the agent CLI, to its model provider, under that provider's terms, (b) `git push` and `gh`/`glab` calls that you or an agent trigger, (c) **Post comments**, which sends comments to GitLab through Kiro, and (d) the browser tool's normal web traffic in tabs you grant. Alphonse itself has no telemetry and no outbound calls. See [Alphonse Bot](bot.md#what-leaves-your-machine) for what the chat bar sends.
