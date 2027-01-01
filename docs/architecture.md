# System architecture

Alphonse runs entirely on your machine as a few cooperating processes: the job engine, the tick loop, stage agents, the guard and the board server. This page maps those components, lists each process and its lifetime, walks through one stage pass step by step, and names the technology stack.

## Component map

```mermaid
flowchart LR
  subgraph User machine
    U[Developer] -->|/alphonse request| CLI[Agent CLI<br/>Claude Code / OpenCode / Kiro]
    U -->|browser, loopback| BOARD[Board server<br/>Bun.serve 127.0.0.1:8766-8776]
    VS[VS Code extension] -->|opens terminal + CLI| CLI
    CLI -->|bin/job create, brief| JOB[Job engine<br/>bin/job]
    CLI -->|nohup| TICK[Tick loop<br/>bin/tick loop]
    TICK -->|one stage pass| STAGE[Fresh stage agent<br/>CLI subprocess]
    STAGE -->|every tool call| GUARD[Guard hook<br/>bin/guard]
    STAGE -->|status, files| JOB
    TICK -->|gate| JOB
    BOARD -->|human actions| JOB
    JOB --> STATE[(.planning/alphonse/<br/>job.json, audit.log, config.json)]
    JOB --> WT[(.worktrees/&lt;job&gt;<br/>git worktree per job)]
    BOARD --> DB[(alphonse.db<br/>SQLite: sessions)]
    STAGE -. optional .-> BROWSE[browse.ts] --> BRIDGE[Bridge 127.0.0.1:9223] --> EXT[Chrome extension] --> TAB[Tabs in Agent group]
  end
  JOB -->|git push, gh / glab| FORGE[(GitHub / GitLab)]
```

## Runtime processes

| Process         | Started by                                       | Lifetime                                                                       | Concurrency                                              |
| --------------- | ------------------------------------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `bin/job`       | The orchestrator agent, the tick loop, the board | One command                                                                    | Serialized per project by `flock` on `job.lock`          |
| `bin/tick loop` | The orchestrator, with `nohup`                   | Until stopped, or when its owner is gone                                       | One per project (`tick-loop.lock`, non-blocking `flock`) |
| Stage agent     | `tick`, through `runAgent`                       | One pass; default timeout 7,200 s (`pass_timeout`); own process group          | **One agent at a time per project** (`agent.lock`)       |
| Board server    | `bin/job board`, which runs `bin/board ensure`   | Exits after 1,800 s with no requests (`ALPHONSE_BOARD_IDLE`), or when orphaned | One per project; a newer code fingerprint replaces it    |
| Browser bridge  | `browse.ts`                                      | Until stopped                                                                  | One per user (`~/.cache/browse/bridge.pid`)              |

`concurrency` in `config.json` (default 3) caps how many jobs may be in progress at once (`src/job/commands/queue.ts`). The agent processes themselves still run one at a time per project, and the board chat takes the same slot.

## How a stage pass works

1. `tick loop` checks that the harness policy is installed and current (`policyGaps`, then `cmdInstall`), takes the loop lock, and ticks every 15 seconds by default, or at once after progress. [The tick loop](tick-loop.md) describes each tick in full.
2. `job queue` lists runnable jobs. Any job whose state disagrees with the audit log is parked first (`enforce`).
3. For each runnable stage, `tick` builds a prompt. The shared prefix comes first (run rules, `nodes/rules.md`, the stage hint, the stage’s `on_demand` rules, the standing rules), then `For this job:` with the job’s own lessons, notes and stack. The order lets the provider’s prompt cache reuse the prefix (`src/tick/run/prompt.ts`, tested in `src/tick/test/run.test.ts`).
4. `runAgent` spawns the CLI detached in its own process group, with its stdout going straight to `.planning/alphonse/runs/<start>-<pid>.jsonl`, so the agent keeps logging even if `tick` dies (`src/tick/run/agent.ts`).
5. The agent writes its stage file, or calls `job status`. Every tool call passes through the guard hook.
6. `bin/job advance` reads the file’s first line (`STATUS:`, `VERDICT:`, `GATE:`), checks that the transition is legal, and saves the new stage with an audit line.

## Technology stack

| Layer           | Choice                                                                      | Where                                    |
| --------------- | --------------------------------------------------------------------------- | ---------------------------------------- |
| Runtime         | Bun ≥ 1.4.5 (`bun:sqlite`, `bun:ffi`, `Bun.serve`, `Bun.build`, `bun test`) | everything                               |
| Language        | TypeScript 7 (strict), plus plain ES modules in the Chrome extension        | `src/`, `bin/`, `browser/`, `dashboard/` |
| UI              | React 19 function components, bundled by `Bun.build` and committed          | `dashboard/`                             |
| Storage         | JSON files, an append-only JSONL audit log, SQLite (WAL) for board sessions | `.planning/alphonse/`                    |
| Version control | git worktrees, plus `gh` / `glab` for PRs and MRs                           | `src/job/repo/`                          |
| Lint and format | `oxlint` (type-aware), `oxfmt`, `knip`, `commitlint`                        | `package.json`                           |
| Type check      | `tsrs` (fast native checker), with `tsc` as reference                       | `package.json`                           |
| CI              | GitHub Actions, CodeQL, Dependabot, Renovate, artifact attestations         | `.github/`                               |
| Agent CLIs      | Claude Code, OpenCode, Kiro                                                 | `src/tick/`, `src/board/engines/`        |

There are no runtime npm dependencies for the engine. All entries in `package.json` are `devDependencies`, and React exists only to build the committed dashboard bundle.
