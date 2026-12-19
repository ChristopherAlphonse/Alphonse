# Alphonse: technical handoff and due-diligence guide

A full account of what Alphonse is, the problem it solves, how it is built, how it is secured, why each major decision was made, and how to run it. It is written for four readers:

| Reader                          | Start with                                                                                                                             |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Business owner or acquirer      | [1](#1-executive-summary), [2](#2-the-problem-and-why-it-exists), [12](#12-risk-register-and-due-diligence-findings)                   |
| Principal engineer or architect | [4](#4-system-architecture), [5](#5-component-deep-dives), [8](#8-decision-records-pros-cons-and-alternatives)                         |
| Security reviewer               | [7](#7-security-architecture), [8](#8-decision-records-pros-cons-and-alternatives), [12](#12-risk-register-and-due-diligence-findings) |
| Engineer taking over operations | [9](#9-operations-runbook), [10](#10-engineering-and-quality), [6](#6-data-and-state)                                                  |

Every claim names the file that backs it. Where a statement is an inference rather than something the code or history proves, it says so. Snapshot: version `1.43.1` of the root package, `0.3.0` of the VS Code extension and `1.31.0` of the browser extension, December 2026.

---

## Contents

1. [Executive summary](#1-executive-summary)
2. [The problem and why it exists](#2-the-problem-and-why-it-exists)
3. [Product: the workflows and why each exists](#3-product-the-workflows-and-why-each-exists)
4. [System architecture](#4-system-architecture)
5. [Component deep-dives](#5-component-deep-dives)
6. [Data and state](#6-data-and-state)
7. [Security architecture](#7-security-architecture)
8. [Decision records: pros, cons and alternatives](#8-decision-records-pros-cons-and-alternatives)
9. [Operations runbook](#9-operations-runbook)
10. [Engineering and quality](#10-engineering-and-quality)
11. [Release and supply chain](#11-release-and-supply-chain)
12. [Risk register and due-diligence findings](#12-risk-register-and-due-diligence-findings)
13. [Glossary](#13-glossary)
14. [Evidence index](#14-evidence-index)

---

## 1. Executive summary

**What it is.** Alphonse is a local "software factory" for AI coding agents. A developer asks for a feature, a code review or an acceptance check, and Alphonse breaks the work into fixed stages (shape, spec, build, gate, review, polish, ship). It runs each stage with a fresh agent in an isolated git worktree and moves the job forward only when a file or a command's output proves the stage is done. A local web board shows every job, and the human makes the decisions that matter: approving the spec, committing, unblocking, posting review comments and merging.

**Who it is for.** Teams and individual engineers who already use an agent CLI (Claude Code, OpenCode or Kiro) and want the agent's output to arrive as reviewed, tested, committed branches with PR bodies, not as unverified chat claims.

**What makes it different.**

- **Evidence over assertion.** An agent saying "done" changes nothing. A stage advances only on a status line in its own file, a passing gate command, or a human click (`src/job/logic/justify*.ts`, `src/job/commands/gate.ts`).
- **The human keeps the irreversible decisions.** Spec approval, local commit and unblock can only come from the board's own process. The CLI refuses them (`src/job/state.ts` `isHuman`, `src/job/commands/shared.ts` `humanOnly`).
- **Tamper-evident state.** Every state change is appended to an audit log. Job state is rebuilt from that log and compared on every move, and a mismatch parks the job (`src/job/logic/integrity.ts`, `src/job/logic/enforce.ts`).
- **Agents cannot weaken the tests that judge them.** The gate fails a job that deletes, edits or skips an existing test unless the human-approved spec names that path (`src/job/logic/oracle.ts`).
- **One engine, three agent CLIs.** The same policy, guard and stage rules drive Claude Code, OpenCode and Kiro (`src/tick/`, `policy/`).
- **Local-first.** No server, account, telemetry or cloud component of its own. Everything runs on the developer's machine, and the board listens only on `127.0.0.1`.

**Shape of the codebase.** About 24,000 lines of TypeScript and JavaScript in production code and 12,700 lines of tests (958 tests in 120 files), all run with Bun. MIT licence, a single maintainer, 28 releases recorded in `CHANGELOG.md` (1.26.1 to 1.43.1).

**Add-ons.**

- **Browser skill** (`browser/`): lets agents drive tabs in the user's own signed-in Chrome, through a paired extension with mutual authentication and user-controlled restrictions.
- **VS Code extension** (`vscode/`): a one-keystroke launcher that opens the user's agent CLI in an editor tab with the Alphonse skill loaded.

**Key risks for a buyer** (detail in [section 12](#12-risk-register-and-due-diligence-findings)): there is no sandbox for the project's own check commands (a documented design limit); the core engine is POSIX-only (it uses `flock` through libc), so native Windows is unsupported outside the browser tool; CI runs only when a PR is labelled; there is one maintainer and one code owner; and the guard has documented gaps around PowerShell and hook failure modes.

---

## 2. The problem and why it exists

### The problem

AI coding agents are fast and capable, but out of the box they have five failure modes that make their work hard to trust at team or enterprise scale:

| Failure mode                        | What happens without a harness                                                  | What Alphonse does                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **Claimed, not proven, completion** | The agent says "all tests pass" without running them, or after weakening them.  | The gate runs the project's own checks and records the result with a git tree fingerprint.          |
| **Scope drift**                     | The agent builds something adjacent to what was asked.                          | A written spec, approved by a human and pinned by its SHA-256 hash, defines "done".                 |
| **Unsafe or irreversible actions**  | Force pushes, hook bypasses, `git reset --hard`, edits to CI config or secrets. | A deny-first shell policy plus a guard hook that fails closed blocks them in every harness mode.    |
| **Context collapse on long tasks**  | One long session loses track, compacts away decisions, and mixes concerns.      | Each stage is a fresh agent with a small, stage-specific prompt and a cacheable shared prefix.      |
| **No audit trail**                  | Nobody can say who approved what, or whether state was edited.                  | An append-only audit log with an actor on every line, cross-checked against job state on each move. |

### Why this matters now

Agents already write production code. The bottleneck has moved from writing code to trusting it: reviewing it, knowing it was tested, and knowing the agent did not take a shortcut. Alphonse's thesis, stated in `README.md`, is **"Agents do the work. You approve the steps that matter."** It turns agent output into the same artifacts a strong engineering team produces: a spec, a passing gate, reviewed code, a PR body and an audit trail.

### Who benefits

- **Engineers** get finished, reviewed branches instead of chat transcripts to verify.
- **Reviewers** get verified findings with evidence tags (`VERIFIED (read)`, `VERIFIED (ran)`, `[ASSUMPTION]`), ready to paste into a PR.
- **Leads and security** get a fixed set of human-owned decisions, an audit log, and a policy that blocks destructive commands even when an agent runs unattended.
- **Enterprise SaaS teams** get a stage checklist covering tenant isolation, authorization, data handling, migrations, rollout, reliability and observability (`nodes/rules.md`), so every spec and review must address those concerns or say why they do not apply.

---

## 3. Product: the workflows and why each exists

A user opens a project in an agent CLI and types `/alphonse <request>` (Claude Code, Kiro) or `@alphonse <request>` (OpenCode). The first call sets the project up and returns a board link. There are three workflows, each a board.

### 3.1 Build (Feature board)

**Purpose.** Take an idea to a reviewed, committed local branch with a PR body.

**Default order** (`src/job/pipeline/pipeline.ts` `BASE_ORDER`): `shape → spec → build → [gate] → build-review → polish → [gate] → ship → ready`.

| Stage          | What it does                                                                                     | Model tier | Why it exists                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------ | ---------- | -------------------------------------------------------------------------------------------------------------------- |
| `shape`        | Clarifies the request, or rejects it with `rejection.md`.                                        | small      | Stops a vague or bad request before any spec or code is written.                                                     |
| `spec`         | Writes `spec.md`: decisions, behaviour, non-goals, acceptance criteria, a "Done means" line.     | **large**  | The spec is the contract. It is the one stage where reasoning quality pays for itself, so it gets the largest model. |
| _human_        | **Approve spec** on the board. Its SHA-256 is recorded, and any later edit cancels the approval. | -          | Nothing is built until a human agrees on what "done" means.                                                          |
| `build`        | Implements the tasks in a private worktree, ticking `tasks.md`, and reports with `job status`.   | small      | Smaller models are cheap and fast once the spec removes ambiguity.                                                   |
| `gate`         | Runs the project's `checks`, plus tests-touched, tests-kept and optional coverage.               | (engine)   | A command's exit code decides, not the agent.                                                                        |
| `build-review` | One fast reviewer gives `VERDICT: PASS` or `CHANGES` (verified blockers only).                   | small      | Catches defects before polish, without the cost of a full review panel.                                              |
| `polish`       | Applies code-quality rules, then the job returns to the gate.                                    | small      | Keeps style and comment hygiene out of the build stage's focus.                                                      |
| `ship`         | Writes `pr-body.md`. It never commits.                                                           | small      | The PR body is the hand-off artifact. Its `Title:` line becomes the commit message.                                  |
| _human_        | **Commit locally** on the board, or a plain `git commit`.                                        | -          | The human decides when code lands on the branch.                                                                     |

**Routes** (`src/job/commands/create.ts`, `src/job/logic/workflow.ts`):

- `--quick`: only `spec → build → ship`. It keeps the spec approval and the gate, and skips the rest. For small, clear fixes.
- _default_ ("lean"): skips `shape`.
- `--full`: includes `shape`. For unknown designs or causes.

**Optional catalog stages** (`nodes/catalog/`), added from the board chat: `architecture-review` (mid tier), `qa-review`, `test-review`, `amend` (a one-line plan change) and `commit-push`.

A stage that fails `max_rounds` times (default 6) parks the job as `needs-human`, and the user clicks **Unblock**.

### 3.2 Code review (Code review board)

**Purpose.** Turn a branch (`review A..B`) into verified findings and paste-ready comments. **Read-only**: it never writes code and never posts unless the user clicks **Post comments**.

**Order:** `scope → review → reconcile → verify → report → ready`.

- `scope` maps the diff and its boundaries.
- `review` runs the `code`, `qa` and `test` reviewer roles, plus `architecture` and `security` when routed. Security runs only when the diff touches auth, input parsing or secrets.
- `reconcile` merges the reviewers' findings and holds the enterprise checklist once.
- `verify` re-checks findings against the code.
- `report` writes `report.md` and `comments.md`.

**Why it is shaped this way.** Several narrow reviewers find more than one broad reviewer, but they also produce duplicates and false positives. Reconcile and verify exist to remove both before a human reads anything. The worktree is checked out detached at the reviewed commit, and any edit to tracked files parks the job (`src/job/logic/integrity.ts` `worktreeProblems`).

**Investigate mode** (`--investigate`) is a review with no diff: a question about the project ("how good is the contrast of our themes?") answered read-only.

### 3.3 Prove (Acceptance board)

**Purpose.** Run finished work for real and record `STATUS: PASS` or `FAIL` in `uat.md`. One stage, read-only.

**Why.** Unit tests prove code paths. Acceptance proves the feature works as a user would use it. Keeping it separate means it can be run on work Alphonse did not build.

### 3.4 Board chat (Alphonse Bot)

A chat bar on the board, defined in `board-agent.md`, answers questions about Alphonse and makes a small set of changes: stage notes (`brief`), standing rules, editing a job's markdown files, starting a job, and **proposing** pipeline changes, which the board then applies. It cannot approve, commit, unblock, advance stages or edit code. It runs on the cheapest model of the chosen engine (`haiku`, low effort) (`src/board/engines/ask.ts`).

### 3.5 What stays with the human

From `README.md` and enforced in code:

| Decision                | Enforced by                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------- |
| Approve spec            | `humanOnly()`; the approval is valid only while `spec.md` matches the recorded SHA-256. |
| Commit locally (button) | `humanOnly()`; `cmdCommit` needs `GATE: PASS` with the same tree fingerprint.           |
| Unblock                 | `humanOnly()`                                                                           |
| Post review comments    | Only a board click writes `post-requested.md`; `SKILL.md` forbids posting without it.   |
| Merge a PR or MR        | Never done by Alphonse. No code path merges or approves.                                |

---

## 4. System architecture

### 4.1 Component map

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

### 4.2 Runtime processes

| Process         | Started by                                       | Lifetime                                                                       | Concurrency                                              |
| --------------- | ------------------------------------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `bin/job`       | The orchestrator agent, the tick loop, the board | One command                                                                    | Serialized per project by `flock` on `job.lock`          |
| `bin/tick loop` | The orchestrator, with `nohup`                   | Until stopped, or when its owner is gone                                       | One per project (`tick-loop.lock`, non-blocking `flock`) |
| Stage agent     | `tick`, through `runAgent`                       | One pass; default timeout 7,200 s (`pass_timeout`); own process group          | **One agent at a time per project** (`agent.lock`)       |
| Board server    | `bin/job board`, which runs `bin/board ensure`   | Exits after 1,800 s with no requests (`ALPHONSE_BOARD_IDLE`), or when orphaned | One per project; a newer code fingerprint replaces it    |
| Browser bridge  | `browse.ts`                                      | Until stopped                                                                  | One per user (`~/.cache/browse/bridge.pid`)              |

`concurrency` in `config.json` (default 3) caps how many jobs may be in progress at once (`src/job/commands/queue.ts`). The agent processes themselves still run one at a time per project, and the board chat takes the same slot.

### 4.3 How a stage pass works

1. `tick loop` checks that the harness policy is installed and current (`policyGaps`, then `cmdInstall`), takes the loop lock, and polls every few seconds.
2. `job queue` lists runnable jobs. Any job whose state disagrees with the audit log is parked first (`enforce`).
3. For each runnable stage, `tick` builds a prompt. The shared prefix comes first (run rules, `nodes/rules.md`, the stage hint, the stage's `on_demand` rules, the standing rules), then `For this job:` with the job's own lessons, notes and stack. The order lets the provider's prompt cache reuse the prefix (`src/tick/run/prompt.ts`, tested in `src/tick/test/run.test.ts`).
4. `runAgent` spawns the CLI detached in its own process group, with its stdout going straight to `.planning/alphonse/runs/<start>-<pid>.jsonl`, so the agent keeps logging even if `tick` dies (`src/tick/run/agent.ts`).
5. The agent writes its stage file, or calls `job status`. Every tool call passes through the guard hook.
6. `bin/job advance` reads the file's first line (`STATUS:`, `VERDICT:`, `GATE:`), checks that the transition is legal, and saves the new stage with an audit line.

### 4.4 Technology stack

| Layer           | Choice                                                                      | Where                                    |
| --------------- | --------------------------------------------------------------------------- | ---------------------------------------- |
| Runtime         | Bun ≥ 1.4.5 (`bun:sqlite`, `bun:ffi`, `Bun.serve`, `Bun.build`, `bun test`) | everything                               |
| Language        | TypeScript 7 (strict), plus plain ES modules in the Chrome extension        | `src/`, `bin/`, `browser/`, `dashboard/` |
| UI              | React 19 function components, bundled by `Bun.build` and committed          | `dashboard/`                             |
| Storage         | JSON files, an append-only JSONL audit log, SQLite (WAL) for board sessions | `.planning/alphonse/`                    |
| Version control | git worktrees, plus `gh` / `glab` for PRs and MRs                           | `src/job/repo/`                          |
| Lint and format | `oxlint` (type-aware), `oxfmt`, `knip`, `commitlint`                        | `package.json`                           |
| Type check      | `tsrs` (fast native checker), with `tsc` as reference                       | `package.json`                           |
| CI              | GitHub Actions, CodeQL, Dependabot, artifact attestations                   | `.github/`                               |
| Agent CLIs      | Claude Code, OpenCode, Kiro                                                 | `src/tick/`, `src/board/engines/`        |

There are no runtime npm dependencies for the engine. All entries in `package.json` are `devDependencies`, and React exists only to build the committed dashboard bundle.

---

## 5. Component deep-dives

### 5.1 Job engine (`bin/job`, `src/job/`)

**Role.** The only writer of job state. Every other actor (agents, the board, the loop) goes through its commands.

**Key modules.**

| Module                                   | Responsibility                                                                                                   |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `state.ts`                               | Paths, the `Job` type and validator, atomic save (temp file and `rename`), the `isHuman` flag, the audit helper. |
| `logic/justify*.ts`                      | Per-stage evidence rules: which file and status line make a move legal.                                          |
| `logic/workflow.ts`                      | Legal transitions per workflow and route.                                                                        |
| `logic/integrity.ts`, `logic/enforce.ts` | Rebuild state from `audit.log`, compare it with `job.json`, park on mismatch.                                    |
| `logic/oracle.ts`                        | Detect deleted, weakened or skipped tests.                                                                       |
| `logic/repeats.ts`                       | When one harness failure repeats, open a `fix-<sha256-prefix>` job.                                              |
| `commands/gate.ts`                       | Run checks, write `round-N/checks.md` with `GATE`, `TREE` and `REASON`.                                          |
| `commands/approve.ts`, `ship.ts`         | Human-only approval and commit.                                                                                  |
| `repo/repo.ts`                           | Worktrees, the tree fingerprint, protected-path hits.                                                            |
| `repo/open-pr.ts`                        | Push the branch (never forced) and open or update a PR/MR with `gh` or `glab`.                                   |
| `pipeline/`                              | Per-project stage order, custom stages, propose and apply.                                                       |
| `runs.ts`, `sessions.ts`                 | Normalize the three CLIs' event streams; SQLite session index.                                                   |

**Atomicity and concurrency.** `saveJob` writes a temp file and renames it, so a crash never leaves half a `job.json`. Commands that change state run under an exclusive `flock` on `.planning/alphonse/job.lock`, called through `bun:ffi` into libc (`src/lib/lock.ts`). The lock is re-entrant within one process, so nested calls do not deadlock.

**The gate** (`src/job/commands/gate.ts`):

1. Fails immediately if the change touches a protected path. The floor list is always on (`src/lib/config.ts` `PROTECTED_FLOOR`): CI configs, `CODEOWNERS`, `.env*`, git hooks, `.npmrc`, `.gitmodules`, `.gitattributes` and Alphonse's own state.
2. Runs each named check with `/bin/sh -c` in the job's worktree, with `ALPHONSE_HUMAN_KEY` removed from the environment and a timeout (default 30 minutes).
3. Adds `tests-touched` (source changed but no test changed fails, unless the build stage gave a reason), `tests-kept` (the oracle check) and optional `coverage`.
4. Computes the **tree fingerprint**: `git read-tree HEAD`, `git add -A` and `git write-tree` into a scratch index, so the user's real index is never touched (`fingerprint` in `repo.ts`). A later commit must match this tree.
5. Writes `GATE: PASS|FAIL`, `TREE: <sha>` and `REASON:`, appends failures to `lessons.md` for the next round, and audits the result.

### 5.2 Tick loop (`bin/tick`, `src/tick/`)

**Role.** Installs the per-harness policy, then drives stages unattended.

- `tick setup|install|check|print|doctor`: writes the harness files (section 5.4). Files it writes carry a stamp (`alphonse-gen v1 sha256:<digest>`, `src/tick/files/stamp.ts`). A file of the same name that Alphonse did not write is backed up as `<file>.alphonse-backup` before it is replaced. Generated files are added to `.git/info/exclude` so `git status` stays clean.
- `tick loop <harness>`: the unattended driver (section 4.3). It refuses a harness that differs from `config.json` and never reads `PATH` to choose one.
- **Compaction** (`src/tick/run/compaction.ts`): `compact_at` (default 50%) reaches Claude Code through `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` and Kiro through `.kiro/settings/cli.json`. OpenCode is not applied, because its setting takes tokens, not a percentage.
- **Login guard**: if a harness refused its login, an `auth-<harness>.block` file stops further passes until the user signs in.

### 5.3 Board server and dashboard (`src/board/`, `dashboard/`)

**Server.** `Bun.serve` on `127.0.0.1`, trying ports 8766 to 8776 (`src/board/process/lifecycle.ts`). It serves the dashboard page, `/api/*` JSON, and two committed bundles. It rebuilds the bundle on request only in a checkout that has `node_modules/react`.

**Human actions.** `POST` routes run their action inside `asHuman(...)`, which flips a process-local boolean for the duration of the call (`src/job/state.ts`). No CLI process can set it, so the board process is the only place a human action can originate.

**Authentication** (detail in section 7.3): a one-time sign-in code in the link, exchanged for an `HttpOnly; SameSite=Strict` session cookie scoped to the port. Every `POST` also needs a loopback `Host` header and a custom `x-alphonse: 1` header.

**Dashboard.** React 19 views for the board canvas, side panel, chat, file editor, a Docs page that renders `docs/` (including this guide) with Alphonse Bot answering questions about the open page, and the Sessions, Worktrees and Sync popovers. The file editor is an uncontrolled textarea, so polling never moves the caret. Live reload works by polling every 2 seconds and comparing the bundle's `source-hash` stamp. Bun's own HMR is deliberately not used, because its routes bypass the board's host and session checks (`docs/dashboard.md`).

**Agent engines** (`src/board/engines/`): drivers for the three CLIs, used by the chat (`ask.ts`), comment posting (`post.ts`) and PR opening (`open-pr.ts`). Comment posting runs Kiro with a narrow tool allowlist (`execute_bash`, `fs_read`, and three GitLab MCP tools), and its prompt forbids approving, merging, pushing or editing.

### 5.4 Harness adapters and policy (`src/tick/`, `policy/`)

One policy per harness, in that harness's own format: `policy/claude.json`, `policy/opencode.policy.jsonc` and `policy/kiro.json`. The Claude policy has 27 deny, 60 ask and 260 allow rules.

| Harness  | Pass command                                                    | Files `tick setup` writes                                                                                            |
| -------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| claude   | `claude -p <prompt> --output-format stream-json --verbose`      | `.claude/settings.local.json` (merged, with a backup), guard hook, status hook, `.claude/agents/alphonse-<stage>.md` |
| opencode | `opencode run --format json <prompt>`                           | `opencode.jsonc`, guard files, `.opencode/plugins/alphonse-guard.js`                                                 |
| kiro     | `kiro-cli chat --v3 --no-interactive --agent alphonse <prompt>` | `.kiro/agents/*.json` with inline hooks and per-stage write scopes, guard files                                      |

**Per-stage restrictions** (`src/tick/files/agents.ts`):

- Stage agents lose subagents, web fetch and web search. OpenCode drops `task`, `webfetch`, `websearch` and `codesearch`, and Kiro stages lose `subagent`. Only the orchestrator spawns agents.
- Each node names a model tier, mapped per harness. On Claude Code: `large → opus`, `mid → sonnet`, `small → haiku`.
- Kiro stages get a write scope from the node's `writes` field: `planning`, `code` (worktrees and the job folder) or `notes` (the job folder only). Claude stages do not yet have per-stage scopes (see section 12).
- A read-only **explore** agent (Read, Grep, Glob) answers wide searches so stage agents keep a small context.

### 5.5 Guard (`bin/guard.ts`, `bin/guard-lib/`)

A Bun script run as a `PreToolUse` hook (Claude Code, Kiro) or through a plugin (OpenCode) before each tool call. It exits 2 to block, with the reason on stderr.

**For shell tools** (`checkShell`):

1. Strips file-descriptor duplications (`2>&1`), then splits the command on `&&`, `||`, `;`, `|`, `&`, newlines, brackets, `$(` and backticks, including `$(` and backticks inside double quotes. An unclosed quote is blocked.
2. Checks the whole command and each segment against **deny**, then **ask**. In unattended mode, "ask" also blocks.
3. For each segment it tracks `cd`, then reads push arguments itself (`checkPush`: force, `+ref`, `:ref`, `--delete`, `--mirror`), checks access to other jobs' worktrees and branches (`checkPeers`), checks hook-bypass flags (`checkFlags`), and finally requires an **allow** match.
4. Resolves each redirect target. A target containing `$` is blocked, and every other target is checked against the write rules.

**For write tools** (`checkWrites`): every path, including those inside OpenCode patch text, is resolved through its real path and checked against `no_write`: harness configs, `.git/`, and Alphonse's `job.json`, `audit.log`, `audit.seal`, `config.json` and `standing.md`. When the stage has a write scope, the path must also fall inside it (`write_only`).

**Fail closed.** Any exception becomes a block ("the guard could not read this call"). The hook command itself exits 2 if `bun` is missing, because Claude Code treats a hook that cannot start (exit 1) as "allowed" (`src/tick/files/guard.ts`).

### 5.6 Stage definitions (`nodes/`, `skills/`)

Each stage is a JSON node with `id`, `workflow`, `skill`, `model`, `writes`, a one-line `hint` and `on_demand` rules. `nodes/rules.md` is the shared rulebook for every stage: the enterprise checklist, the file format (status header, title, a TL;DR in one to three sentences), the no-real-customer-data rule, and the code-quality rules. `skills/` holds compact skill texts that are inlined into prompts, so Alphonse needs no other installed skill.

### 5.7 Browser skill (`browser/`)

**Problem it solves.** Agents often need a real browser: to check a deployed page, read a dashboard behind single sign-on, or test a local app. Headless browsers have no access to the user's signed-in sessions, and handing an agent a full browser profile is dangerous.

**Design.** `agent → browse.ts (CLI) → bridge on 127.0.0.1:9223 → Chrome extension → tabs in the blue "Agent" group`. The agent sees only tabs the user puts in that group, and clicking the extension icon grants or takes back access. When a page needs the human (sign-in, 2FA, payment), the agent hands the tab over. A card and a WAIT badge persist across reloads and redirects until the user is done.

**Security model** (`docs/browser-security.md`, tested by `browser/scripts/test/security.test.ts` and `attack.e2e.test.ts`):

- The extension has no content scripts, no `externally_connectable`, no web-accessible resources and no `runtime.onMessage` listener, so web pages cannot talk to it.
- Its CSP is `script-src 'self'; object-src 'self'`. It has no `scripting` permission and no `eval`, `Function`, string timers or WebAssembly.
- The bridge accepts the extension WebSocket only from the fixed extension origin, refuses any request carrying a browser `Origin`, requires a bearer token (a random UUID in a `0600` file) for CLI calls, accepts only known ops with typed fields, and refuses to run elevated (root, or a Windows High or System integrity token).
- The extension and bridge pair once with a short code, then prove a shared key to each other on every connection (section 7.2).
- User rules in the options page (allow and block lists, HTTPS only, block code-execution sites, block downloads, guard page scripts, block uploads and others) can be locked by Chrome enterprise policy (`managed_schema.json`). The bridge protocol has no settings operation, so **an agent can never relax its own rules**.
- The activity log keeps the last 200 commands, naming elements by label and never recording typed text.

### 5.8 VS Code extension (`vscode/`)

**What problem it solves.** Starting Alphonse means opening a terminal in the right folder, starting the right CLI with the right model, and typing the skill prompt. That friction is small but repeated many times a day, and it is where people pick the wrong model or the wrong folder. The extension reduces it to one keystroke.

**What it does** (`vscode/extension.js`, 75 lines):

1. Registers **Open Alphonse** (`⌘⌥A` on macOS, `Ctrl+Alt+A` on Windows and Linux, a command palette entry and an editor title button).
2. Finds the first CLI that is installed, in the order set by `alphonse.clis` (default `claude`, `opencode`, `kiro`). It searches `PATH` plus common install folders (`~/.local/bin`, `~/.opencode/bin`, `~/.claude/local`, `/opt/homebrew/bin`, `/usr/local/bin`), because VS Code launched from a dock often has a shorter `PATH` than a shell.
3. Opens a terminal **in an editor tab** (not the bottom panel), in the first workspace folder, and sends `"Use the alphonse skill"` to the CLI.
4. Starts Claude Code and Kiro with `--model claude-opus-5.5 --effort high`, for that session only (nothing is written to CLI settings). OpenCode is left on its own defaults, because it needs a `provider/model` id and has no effort flag.

**Why it is built this way.**

| Decision                                                     | Why                                                                                                                                         | Trade-off                                                             |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| A launcher, not an in-editor agent UI                        | The value is in the CLI, the skill and the board. Re-implementing chat in VS Code would duplicate the board and tie Alphonse to one editor. | No inline diff review in the editor; the board is the review surface. |
| Plain JavaScript, no build step, no runtime dependencies     | Smallest possible attack and maintenance surface for a Marketplace package.                                                                 | No TypeScript type checking inside the extension itself.              |
| Terminal in an editor tab                                    | Agent sessions are long and wide; the bottom panel is too small.                                                                            | Opinionated layout.                                                   |
| Pin model and effort on the command line, not in settings    | It avoids changing the user's global CLI configuration.                                                                                     | The model is hard-coded; changing it needs an extension release.      |
| Published through Trusted Publishing (`vsce publish --oidc`) | No long-lived Marketplace token stored in GitHub secrets.                                                                                   | Depends on the Marketplace's OIDC support.                            |

Publisher `christopheralphonse`, package `alphonse-launcher`, needs VS Code `^1.80.0`, released separately through `.github/workflows/vscode-publish.yml`.

### 5.9 Supporting scripts (`scripts/`)

| Script                                                                 | Purpose                                                                                             |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `route.ts`, `route-hook`, `route-rules.json`                           | A prompt hook that suggests stack-specific skills from the changed files. It never blocks a prompt. |
| `alphonse-teach-hook`                                                  | A `UserPromptSubmit` hook that adds narration instructions when Alphonse is mentioned.              |
| `statusline`                                                           | Claude Code status line: model, folder, branch, context, usage, last skill.                         |
| `autocommit`, `autocommit.ps1`                                         | An optional foreground auto-commit loop for personal use; it stops itself after 30 minutes.         |
| `check-private-names`, `check-private-history`, `check-commit-message` | Privacy guards run from `.githooks/` (section 7.6).                                                 |
| `ci/*`                                                                 | Version calculation, changelog, IOC scan, advisory sources, workflow-hardening validator.           |
| `build-dashboard.ts`                                                   | Bundles the dashboard and stamps its source hash.                                                   |

---

## 6. Data and state

All state lives in the user's project, under `.planning/` and `.worktrees/`, which users are told to add to `.gitignore`.

| Path                                             | Format                  | Written by         | Contents                                                                                                                                                        |
| ------------------------------------------------ | ----------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.planning/alphonse/config.json`                 | JSON                    | User               | `harness`, `checks`, `max_rounds` (6), `concurrency` (3), `checks_timeout` (1,800 s), `protected_paths`, `test_paths`, `coverage`, `compact_at`, `pass_timeout` |
| `.planning/alphonse/jobs/<id>/job.json`          | JSON                    | `bin/job` only     | Stage, round, approvals (with spec SHA-256), branch, worktree, commit, notes                                                                                    |
| `.planning/alphonse/jobs/<id>/*.md`              | Markdown + header       | Stage agents, gate | `spec.md`, `tasks.md`, `round-N/checks.md`, `pr-body.md`, review files, `uat.md`, `lessons.md`                                                                  |
| `.planning/alphonse/audit.log`                   | JSON lines, append-only | Engine, board      | One object per state change: `ts`, `actor` (human, agent or tick), `action`, `job`, `detail`                                                                    |
| `.planning/alphonse/audit.seal`                  | JSON                    | Engine             | Device, inode and byte length of `audit.log` at the last append                                                                                                 |
| `.planning/alphonse/human.sha256`, `chat.sha256` | Hex, mode `0600`        | Board at start     | SHA-256 of the board's per-run keys                                                                                                                             |
| `.planning/alphonse/alphonse.db`                 | SQLite (WAL)            | Board              | `sessions(id, started)`, `runs(id, session, job)`                                                                                                               |
| `.planning/alphonse/runs/*.jsonl`                | JSON lines              | Agent CLIs         | Event streams; the newest 200 are kept                                                                                                                          |
| `.planning/alphonse/pipeline.json`               | JSON                    | Board (apply)      | Per-project stage order and custom stages                                                                                                                       |
| `.planning/alphonse/standing.md`                 | Markdown list           | Board chat         | Standing rules added to every prompt                                                                                                                            |
| `.planning/alphonse-board/chat.jsonl`            | JSON lines              | Board              | Chat history                                                                                                                                                    |
| `.worktrees/<id>/`                               | git worktree            | Engine             | The job's branch (`feature/<TICKET>`), or a detached head for reviews                                                                                           |
| `~/.cache/browse/` (`BROWSE_STATE`)              | Files, mode `0600`      | Browser bridge     | `bridge.token`, `browser.key` (pairing key), `bridge.pid`                                                                                                       |

**Data classification.** Alphonse stores source code, prompts, agent transcripts and review notes. It holds no customer data by design: `nodes/rules.md` forbids real customer names, emails, tokens or production identifiers in job files, fixtures, tests or commits. Agent transcripts may still contain whatever the agent read from the repository, so `runs/` should be treated as being as sensitive as the source code itself.

**Data leaving the machine.** Only through (a) the agent CLI, to its model provider, under that provider's terms, (b) `git push` and `gh`/`glab` calls the user triggers, and (c) the browser tool's normal web traffic. Alphonse itself has no telemetry and no outbound calls.

---

## 7. Security architecture

The formal argument is in `ASSURANCE_CASE.md`: ten threats (T1 to T10), seven design principles and seven CWE mappings. This section summarizes it and adds the cryptography inventory and the gaps.

### 7.1 Threat model at a glance

| Actor                             | Trust                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------ |
| Local user                        | Trusted                                                                                    |
| Job engine (`bin/job`)            | Trusted as the only state writer, cross-checked against its own audit log                  |
| Stage agent                       | **Semi-trusted**: runs as the user and may make plain commits and pushes                   |
| Agent CLI (harness)               | Semi-trusted: enforces tool policy, and its trust-all modes are still covered by the guard |
| Board server                      | Trusted only for loopback requests carrying a cookie, a custom header and an in-memory key |
| Project repository and its checks | **Untrusted**: they may come from a branch under review                                    |
| Git remote                        | Semi-trusted: branch protection lives on the forge, outside Alphonse                       |

**The central claim:** an agent cannot advance, approve or commit work without evidence, and cannot quietly rewrite the record of what happened.

### 7.2 Cryptography inventory

Alphonse implements **no cryptographic algorithm of its own**. Every primitive comes from the platform: Node's `crypto` module (served by Bun's BoringSSL-based implementation) on the server side, and the browser's WebCrypto (`crypto.subtle`) in the Chrome extension.

| Purpose                                   | Primitive and parameters                                                                                               | Where                                                               | Why this one                                                                                                          |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Board session cookie                      | 32 random bytes (`randomBytes`), base64url                                                                             | `src/board/process/lifecycle.ts`, `src/board/server/security.ts`    | 256 bits from the OS CSPRNG; impossible to guess; lives only in memory and is reissued on each board start.           |
| Board sign-in code (`?c=`)                | 24 random bytes, base64url                                                                                             | same                                                                | 192 bits; exchanged once for the cookie; never written to disk.                                                       |
| Board chat key and human key              | 32 random bytes; only their **SHA-256** is written to disk (`0600`)                                                    | `lifecycle.ts`, `src/job/commands/shared.ts`                        | A process proves it holds the key without the key ever being stored. Comparison is constant-time (`timingSafeEqual`). |
| Spec approval binding                     | SHA-256 of `spec.md`, stored in `job.json` and checked on every read                                                   | `src/job/logic/human.ts`, `state.ts` `fileSha`                      | Any edit to the approved spec, however small, cancels the approval.                                                   |
| Gate tree binding                         | git tree object id from a scratch index (`write-tree`)                                                                 | `src/job/repo/repo.ts` `fingerprint`                                | Ties "checks passed" to an exact tree, so a later commit must contain exactly what was checked.                       |
| Generated-file stamp                      | SHA-256 over the file content                                                                                          | `src/tick/files/stamp.ts`                                           | Tells "Alphonse wrote this and nobody changed it" apart from a user edit, which is backed up before replacement.      |
| Dashboard bundle freshness                | SHA-256 over the sources, tsconfig and React versions                                                                  | `src/board/server/dashboard-hash.ts`                                | Detects a stale committed bundle in CI (`dashboard:check`).                                                           |
| Repeat-failure job id                     | First hex characters of SHA-256 of the failure signature                                                               | `src/job/logic/repeats.ts`                                          | A stable id, so the same failure maps to one fix job. Not a security use.                                             |
| Browser pairing: key agreement            | **ECDH on P-256** (ephemeral key pairs on both sides, non-extractable private keys)                                    | `browser/extension/pairing.js`, `browser/scripts/bridge/pairing.ts` | Standard, available natively in WebCrypto and Bun with no dependency.                                                 |
| Browser pairing: key derivation           | **HKDF-SHA-256**, salt = the 12-character pairing code, info = `"alphonse-browse pairing v1"`, 256-bit output          | same                                                                | Binds the derived key to the human-entered code, so a man in the middle without the code derives a different key.     |
| Browser connection: mutual authentication | **HMAC-SHA-256** over `role \n bridgeNonce \n extensionNonce`, with fresh 32-byte nonces from each side                | same                                                                | Each side proves the key on every connection; the nonces stop replay; the role label stops reflection.                |
| Pairing code                              | 12 characters from a 32-symbol Crockford-style alphabet (60 bits), 10-minute expiry, 5 failed attempts clear all codes | same, `browser/scripts/shared/config.ts`                            | Typeable by a human; brute force is capped by expiry and the failure limit.                                           |
| Bridge CLI token                          | `randomUUID()` (122 random bits) in a `0600` file                                                                      | `browser/scripts/bridge/bridge.ts`                                  | Only processes that can read the user's files can call the bridge.                                                    |
| Constant-time comparison                  | `timingSafeEqual` (server); an XOR loop `sameText` (extension)                                                         | `security.ts`, `shared.ts`, `pairing.js`                            | Avoids leaking secrets through comparison timing.                                                                     |

**What is not encrypted, and why.** Alphonse does not encrypt data at rest, and the board is served over plain HTTP on loopback.

- **At rest:** the files are the user's own source code and notes in their own project directory, protected by the operating system's file permissions and whatever disk encryption the machine uses. Secrets Alphonse creates are written `0600` or kept only in memory.
- **In transit:** loopback traffic never leaves the machine. TLS would need a locally trusted certificate, which adds setup friction and certificate-management risk for no gain against an attacker who is not already running as the user. The real threats on loopback are cross-site requests and DNS rebinding, and those are handled by the `Host` check, the `SameSite=Strict` cookie and the custom header.

### 7.3 Authentication and authorization

**Board.**

- Sign-in: a URL `http://127.0.0.1:PORT/?c=CODE`, printed to the user's terminal, sets `alphonse-board-<port>=<session>; HttpOnly; SameSite=Strict; Path=/`. The page then moves itself to `/` with an HTML redirect rather than a 303, because Chrome treats a redirect from a script-opened link as cross-site and would withhold the `SameSite=Strict` cookie (`src/board/server/pages.ts`).
- Every request needs `Host` to be `127.0.0.1:<port>` or `localhost:<port>`, which defeats DNS rebinding.
- `POST` additionally needs a valid cookie **and** `x-alphonse: 1`. A cross-site form cannot set a custom header, which defeats CSRF.
- Request bodies are capped at 64 KiB.

**Human-only actions.** Authorization is structural, not credential-based. `isHuman()` is a process-local flag that only the board's `POST` handler sets, inside `asHuman()`. The CLI process that an agent runs can never be the board process, so `humanOnly()` refuses approve, commit and unblock from any agent. The audit log then records `actor: human` only for those calls, and `integrityProblems` rejects an approval or commit in `job.json` that has no matching human audit line.

**Board chat.** The chat's agent gets `ALPHONSE_CHAT_KEY` in its environment, and `fromChatBar()` accepts chat-only commands (such as `edit`) only when that key hashes to `chat.sha256`. Stage agents never receive the key.

**Environment hygiene.** `ALPHONSE_HUMAN_KEY` is deleted from the environment of every child the engine spawns: gate checks, git, commits and PR opening (`src/lib/git.ts`, `gate.ts`, `commit-prep.ts`, `open-pr.ts`).

### 7.4 Integrity of state and audit

- **Append-only audit log.** Opened with `O_APPEND`; a short write throws (`src/lib/time.ts`).
- **Seal.** After each append, `audit.seal` records the log's device, inode and size. If the log is later replaced (a new inode) or truncated (a smaller size), the seal is broken: a `violation` line is appended once, and every integrity problem names the broken seal. The board's **Restore audit history** reseals after a human decision.
- **Cross-check.** `auditedState` replays the log for a job (create, advance, unblock, human approve, human commit, restore) and compares the result with `job.json` on every `advance`, `gate` and `commit`, and in each `queue` pass. Any mismatch parks the job as `needs-human`, with the reason in its note.
- **Write protection.** The guard blocks harness edit tools and shell redirects that target `job.json`, `audit.log`, `audit.seal`, `config.json` and `standing.md`.

**Limit, stated plainly.** The seal detects replacement and truncation, not an in-place rewrite that keeps the inode and does not shrink the file, and not a forged line appended by a process that bypasses the guard (for example, inside a permitted script). The log is not a hash chain. A hash chain would not stop an attacker who can also rewrite the chain, because the attacker runs as the same user and the key would have to live on the same machine. See section 8.9 and risk R6.

### 7.5 Command and file policy

- **Order of precedence:** deny beats ask, ask beats allow, and anything unnamed is blocked.
- **Always denied** (`policy/claude.json`): force pushes in every spelling, `--delete`, `--mirror`, `+ref` pushes, `git commit --amend`, `git reset --hard`, `git clean -f`, `--no-verify`, `git commit -n`, `core.hooksPath` changes, `aws s3 rm`, `curl -X POST`.
- **Ask (blocked when unattended):** `git checkout`, `switch`, `merge`, `rebase`, `cherry-pick`, `apply`, `am`, `config`, `clone`, `init`, `gc`, `prune` and similar.
- **Allowed:** read-only tools, plain `git add`, `commit` and `push`, `git rm <named path>`, and the project's build, test and lint tools.
- **Policy self-healing:** an unattended loop reinstalls any missing or changed policy before its first pass (`policyGaps`).

### 7.6 Privacy and leak prevention for the repository itself

- `.githooks/pre-commit` runs `check-private-history --ident` (blocks a work-specific git name or email) and `check-private-names` (scans every tracked and unignored file name and content).
- `.githooks/commit-msg` runs `check-commit-message` (blocks `Co-Authored-By` trailers and work-specific names) and `commitlint`.
- `.githooks/pre-push` scans the author, committer and message of every commit being pushed.
- The pattern list lives **outside the repository** (`$PRIVATE_NAMES_FILE`, otherwise `~/.config/calphonse-skills/private-names`), so the names to hide are never committed. The scripts print `file:line` or commit hashes, never the matched text. A missing or empty list is an error, not a pass.

### 7.7 Known security gaps (from `docs/guard-hooks.md` and `ASSURANCE_CASE.md`)

| Gap                                                       | Effect                                                                                                                        | Status                                                                           |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| No sandbox for `checks` or reviewed code                  | Running checks on an untrusted branch runs that code as the user (CWE-829).                                                   | By design; documented. The user owns `checks` and chooses what to review.        |
| PowerShell is not matched by the guard                    | On Windows, an interactive orchestrator in auto or bypass mode could run PowerShell unchecked. Headless passes still deny it. | Open. Stage agents cannot call PowerShell.                                       |
| Hook `onFailure` is not set                               | If the guard times out, Claude Code lets the call through. (A missing `bun` is already handled with exit 2.)                  | Open; the fix is a single setting.                                               |
| No per-stage write scope on Claude Code                   | Claude stage agents share the orchestrator's write rules; Kiro stages are scoped.                                             | Open; `agent_type` in the hook event makes it possible.                          |
| Skill-injected shell commands skip `PreToolUse`           | Needs `PreSkillShellCommand` (Claude Code 2.1.332+).                                                                          | Open; no skill in this repo injects commands.                                    |
| Pattern matching cannot see inside permitted scripts      | `npm run lint -- --fix` or a build tool's network use is seen only as the outer command (CWE-78, CWE-494 partial).            | Inherent to command-text policy.                                                 |
| Agent navigation to `localhost` is allowed in the browser | An agent can reach local services through the browser.                                                                        | Deliberate, so agents can test local apps; block it with the blocked-sites rule. |

---

## 8. Decision records: pros, cons and alternatives

Each record gives the decision, the evidence in the code, the reasons, the costs, the alternatives that were available, and when the decision should be revisited. Where the reason is inferred from the code rather than written down by the author, it says so.

### 8.1 Bun instead of Node.js

**Decision.** Bun is the only supported runtime and package manager (`package.json` `engines.bun >= 1.4.5`; `AGENTS.md`: "Bun is mandatory").

**Evidence of real dependence, not just preference:**

- `bun:sqlite` for the session database (`src/job/sessions.ts`).
- `bun:ffi` to call libc `flock` for locking (`src/lib/lock.ts`).
- `Bun.serve` for the board and the bridge, including WebSocket upgrade.
- `Bun.build` for the dashboard bundle; `Bun.CryptoHasher`, `Bun.CookieMap`, `Bun.Glob`, `Bun.which` and `Bun.spawnSync` throughout.
- `bun test` for all 120 test files.
- TypeScript executed directly (`#!/usr/bin/env bun` on `.ts` entry points), with no compile step.

**Pros.**

- **Zero-install skill.** Users `git clone` and run. There is no `node_modules`, no transpile and no build step at install time. That matters because Alphonse is installed as an agent skill by symlink (`README.md`), not as a package.
- **One binary, one toolchain.** Runtime, package manager, test runner, bundler, SQLite and FFI in one tool, instead of Node plus `tsx`/`ts-node`, `better-sqlite3` (a native addon that needs compiling), a test framework and a bundler.
- **Fast start-up.** The guard runs before **every** tool call of every agent. Start-up latency is multiplied by thousands of calls per job, and Bun starts TypeScript noticeably faster than Node with a TypeScript loader. (This is the most likely main driver; inferred from the guard's hot path.)
- **Smaller supply chain.** Fewer third-party packages means fewer packages to audit and pin.

**Cons.**

- **Runtime maturity and compatibility.** Bun is younger than Node. Some Node APIs behave differently, and regressions appear between minor versions, so the project must pin a minimum version.
- **Platform coverage.** `bun:ffi` into `libc.so.6` or `libc.dylib` makes the locking layer POSIX-only (`assertPosix`), which rules out native Windows for the engine. A Node version would face the same `flock` problem, but has more mature cross-platform locking packages.
- **Hiring and enterprise familiarity.** More engineers and more enterprise platform teams know Node. Some organizations allow only approved runtimes.
- **Vendor concentration.** Bun is developed by one company. If it stalled, porting the `bun:*` APIs would be a contained but real job: about a dozen call sites across SQLite, FFI, serve, build and test.

**Alternatives considered** (the first is inferred from the code's history):

- **Python.** The code shows signs of a Python origin: `pyDumps` reproduces Python's `json.dumps` byte-for-byte, and `fnmatch` reproduces Python's `fnmatch.fnmatchcase` (`src/lib/json.ts`, `src/job/state.ts`, and the "TypeScript port" message in `src/lib/compat.ts`). This suggests the engine was ported from Python to TypeScript on Bun while keeping existing state files byte-compatible. It is an inference: the shallow git history in this snapshot does not show the port.
- **Node 22+ with `--experimental-strip-types`.** This would remove the TypeScript compile step, but still needs third-party SQLite, FFI, test and bundling packages.
- **Deno.** It offers similar all-in-one benefits and a permission sandbox, but has a smaller ecosystem, and the agent CLIs' plugin ecosystems lean on Node and Bun.

**Revisit if** native Windows support for the engine becomes a requirement, or an acquirer's platform policy forbids Bun.

### 8.2 TypeScript with a native-speed toolchain (`tsrs`, `oxlint`, `oxfmt`)

**Decision.** TypeScript 7 in strict mode, type-checked by `tsrs` (with `tsc` kept as a reference), linted by type-aware `oxlint`, formatted by `oxfmt`.

**Pros:** `bun run check` stays fast enough for agents to run on every change, which matters when agents iterate; strict types catch the state-shape errors that matter most in an engine whose correctness is its product.
**Cons:** `tsrs 7.1.0-rc.1` is a release candidate, and the Oxc tools are younger than ESLint and Prettier, with fewer plugins.
**Alternatives:** ESLint, Prettier and `tsc` (slower, more mature); Biome.
**Revisit if** an RC regression blocks CI. `typecheck:reference` with `tsc` is the fallback, and it is already wired up.

### 8.3 Local-first, loopback-only, with no server component

**Decision.** Everything runs on the developer's machine. The board binds to `127.0.0.1` only. There is no hosted service, account or telemetry.

**Pros:** no data leaves the machine except through the agent CLI and git, which the user already trusts; no infrastructure to run, secure or pay for; no multi-tenant attack surface; works offline apart from the model provider.
**Cons:** no team-wide view across machines; no central policy enforcement; no remote approvals from a phone; each developer installs and updates their own copy.
**Alternatives:** a hosted control plane with local runners, which would be needed for team dashboards, central policy and SSO.
**Revisit if** the product moves to team or enterprise tiers. The audit log and job files are already structured (JSON lines and JSON), so shipping them to a central store is a contained change.

### 8.4 Files plus an append-only log as the source of truth; SQLite only for sessions

**Decision.** Job state is `job.json` per job plus one JSON-lines `audit.log`. SQLite holds only the board-session index.

**Pros:** the state can be read with `cat`, diffed and backed up; agents and humans can read job files directly; atomic rename and `flock` are enough for one machine; the audit log replays into state, which is the core of tamper detection.
**Cons:** no query engine for job history; whole-file reads per job (fine at local scale); multi-machine concurrency is out of scope.
**Why SQLite for sessions only:** the Sessions view needs "which runs belong to which board session", a relational join that is awkward in flat files. WAL mode and a 5-second busy timeout handle the board and loop writing at the same time.
**Alternatives:** SQLite for everything (loses easy reading by agents and the simple replay model); an event store.

### 8.5 Platform cryptography instead of custom algorithms or third-party crypto libraries

**Decision.** Use only `node:crypto` (served by Bun) and WebCrypto. No crypto npm packages and no hand-written primitives.

**Pros:**

- **Correctness:** the platform implementations are widely reviewed and maintained. Writing your own cryptography is a well-known source of severe bugs.
- **Constant-time and CSPRNG guarantees** come built in (`randomBytes`, `getRandomValues`, `timingSafeEqual`).
- **No supply-chain exposure:** crypto packages are high-value targets, and there are none here.
- **The same code in both places:** the pairing module `browser/extension/pairing.js` is imported by both the extension (WebCrypto) and the Bun bridge, so both sides run identical logic.

**Cons:** limited to what WebCrypto offers (no X25519 in every browser, no Argon2 or scrypt); P-256 rather than Curve25519.
**Alternatives:** libsodium or TweetNaCl (adds a dependency and a WASM or JS crypto surface); hand-rolled code (rejected outright).

### 8.6 SHA-256 for secrets, not Argon2id, bcrypt or scrypt

**Decision.** Secrets that must be checked without being stored (the board's chat and human keys) are stored as plain SHA-256 digests and compared in constant time.

**Why that is correct here.** Argon2id, bcrypt and scrypt are **password** hashing functions. They are deliberately slow and memory-hard, so an attacker who steals a hash of a _low-entropy, human-chosen_ password cannot brute-force it cheaply. Alphonse never stores passwords. Its secrets are 256-bit random values from the OS CSPRNG. Brute-forcing a 256-bit random value is infeasible whatever the hash speed, so a slow hash adds no security, only latency on a path that runs on every chat command.

| Property                       | SHA-256 (used)                         | Argon2id                                                 |
| ------------------------------ | -------------------------------------- | -------------------------------------------------------- |
| Right for                      | High-entropy random secrets, integrity | Low-entropy human passwords                              |
| Cost per check                 | Microseconds                           | Tens to hundreds of milliseconds, by design              |
| Available without dependencies | Yes, in Bun and WebCrypto              | Bun has `Bun.password` (Argon2id); WebCrypto has nothing |
| Security gain here             | Already beyond brute force (2^256)     | None                                                     |

**When Argon2id would become the right choice:** if Alphonse ever adds user passwords or human-chosen PINs, for example a hosted team board with local accounts. Then use `Bun.password.hash` (Argon2id by default) with tuned memory and time costs. The **pairing code** is the one low-entropy secret today (60 bits). It is never stored as a hash; it is used once as an HKDF salt, expires in 10 minutes and allows 5 failures. Those controls, not hash slowness, bound guessing.

### 8.7 ECDH + HKDF + HMAC pairing for the browser, not a static shared token

**Decision.** The extension and bridge run a one-time, code-confirmed ECDH exchange to derive a long-term key, then mutually authenticate on every connection with HMAC over fresh nonces.

**Pros:** the long-term key never crosses the wire, even during pairing (only public keys and HMAC proofs do); a man in the middle without the code derives a different key and fails the proof; each side proves itself on every connection, so a rogue local process pretending to be the bridge cannot drive the extension, and a rogue extension cannot use the bridge; revocation means deleting one file (`browse unpair`).
**Cons:** more moving parts than a pasted token; pairing must be redone per Chrome profile; P-256 rather than X25519 (a WebCrypto constraint).
**Alternatives:** a static token pasted into the extension (simpler, but the token would sit in extension storage and travel on every connection); Chrome Native Messaging (needs a host manifest installed in the OS, and the security doc deliberately grants no native-messaging permission).

### 8.8 One git worktree per job

**Decision.** Each job works in `.worktrees/<id>` on its own branch (`feature/<TICKET>`), or a detached head for reviews.

**Pros:** the user's own checkout is never touched by agents; several jobs can be in flight without stepping on each other; review worktrees stay pinned to the reviewed commit, so drift is detectable; the guard can block one job from reading or merging another's worktree (`bin/guard-lib/peers.ts`).
**Cons:** disk use per job; build caches (such as `node_modules`) are duplicated per worktree; worktrees need cleanup (`job cleanup`, the board's Worktrees popover).
**Alternatives:** branches in the main checkout (unsafe while a human works there); full clones (slower and heavier); containers (better isolation, much heavier set-up; see 8.12).

### 8.9 Tamper evidence through a log replay and seal, not cryptographic signing

**Decision.** Detect state forgery by replaying the audit log and sealing its inode and size, rather than signing entries.

**Pros:** no key management; the replay catches the realistic attack (an agent editing `job.json` to approve its own spec or claim a commit), because the log would also need a matching `actor: human` line, which the guard blocks it from writing.
**Cons:** an adversary running as the user who bypasses the guard (for example, from inside a permitted script) could append forged lines or rewrite the log in place. A signature would not fix that either: the signing key would have to live on the same machine, under the same user.
**Alternatives:** signing with a key in the OS keychain behind a user-presence prompt (strong, but adds friction to every human click); writing the audit log to a remote append-only store (needs a server; see 8.3).
**Revisit if** the threat model grows to include hostile local code, or if compliance needs non-repudiation.

### 8.10 A guard that fails closed with deny > ask > allow, on top of each harness's own permissions

**Decision.** Run one guard on every tool call in all three harnesses, even though each harness has its own permission system.

**Pros:** the harnesses' permission modes differ, change between versions, and have "trust all" modes that users switch on; the guard is the one control that behaves the same everywhere; failing closed means a parsing gap blocks rather than allows.
**Cons:** command-text matching cannot see inside a permitted script; a strict allow list creates friction when a project uses an unlisted tool (the remedy is adding it to `policy/*`); every call pays for a Bun start-up.
**Alternatives:** relying on each harness alone (inconsistent); OS-level sandboxing such as seccomp, App Control or containers (stronger but platform-specific; see 8.12).

### 8.11 Supporting three agent CLIs through one code path

**Decision.** Every change to how Alphonse drives agents must cover Claude Code, OpenCode and Kiro together (`AGENTS.md`: "Support every CLI").

**Pros:** no lock-in to one model vendor; enterprises can use whichever CLI their policy approves; the same stage rules and guard apply everywhere.
**Cons:** the lowest common denominator in some places (OpenCode compaction, Kiro token counts and subagent ids are not available; see `docs/harnesses.md`); three sets of vendor behaviour to track; more tests.
**Alternatives:** one first-class harness with community adapters.

### 8.12 No sandbox for the project's checks

**Decision.** The gate runs `checks` directly on the host with `/bin/sh -c`.

**Pros:** works with any stack and any local toolchain, with no container images to maintain; checks run as fast as they do for the developer.
**Cons:** reviewing an untrusted branch executes its code as the user. This is the largest residual risk (T9, CWE-829).
**Alternatives:** running checks in a container (Docker or Podman) or microVM; the `bun run ci:local` script already shows the Docker pattern for this repo.
**Revisit:** first among the hardening items in section 12 for any organization that reviews external contributions.

### 8.13 Committed dashboard bundle

**Decision.** `dashboard/dist/` is built and committed, stamped with a source hash, and CI fails if it is stale.

**Pros:** an installed skill needs no `bun install` and no React; what runs is exactly what was reviewed.
**Cons:** merge conflicts in generated files (resolved by rebuilding); larger diffs (marked as generated in `.gitattributes`).

### 8.14 Small models by default, a large model only for the spec

**Decision.** Every node except `spec` uses the `small` tier (`haiku` on Claude Code), and `architecture-review` uses `mid`.

**Pros:** the spec removes ambiguity, so cheaper models can execute; much lower cost and latency per job; the gate and reviews catch the mistakes small models make.
**Cons:** more rounds on hard tasks; quality depends on spec quality.
**Revisit:** per project, by editing nodes. The VS Code launcher separately starts the _orchestrator_ on a large model (`claude-opus-5.5`, high effort), because orchestration benefits from stronger reasoning.

### 8.15 Prompt layout for caching

**Decision.** Put every job-independent part of the prompt first and the job's own details last.

**Pros:** provider prompt caches reuse the shared prefix across jobs at the same stage, which lowers cost and latency. A test fails if two jobs stop sharing the prefix.
**Cons:** constrains how prompts can be reorganized.

### 8.16 Drive the user's real Chrome, not a headless browser

**Decision.** The browser skill controls the user's own signed-in Chrome through an extension and DevTools protocol access, limited to the tabs in one group.

**Pros:** agents can work behind SSO and 2FA without being given credentials; the human handles sign-in, 2FA and payments through the handoff card; everything is visible on screen.
**Cons:** the agent acts with the user's sessions, so a mistake is a real action (mitigated by tab grouping, user rules and enterprise policy); it needs Chrome and a one-time unpacked-extension load.
**Alternatives:** Playwright or Puppeteer with a separate profile (safer by default, but cannot use the user's sessions without copying credentials).

### 8.17 Release automation through Conventional Commits and release PRs

**Decision.** Squash-merge PR titles decide the version bump. A bot opens a release PR, and a human merging it tags and publishes, with provenance attestation for the root archive and OIDC Trusted Publishing for VS Code.

**Pros:** versions and changelogs need no manual work; a human controls every release; signed provenance; no long-lived publishing token for the Marketplace.
**Cons:** depends on disciplined PR titles; `docs:` and `chore:` merges never release on their own; three separate release trains (root, browser, VS Code) to understand.

---

## 9. Operations runbook

### 9.1 Requirements

- Bun ≥ 1.4.5 on macOS or Linux. Windows is supported only for the browser tool and the VS Code launcher (see risk R2).
- One agent CLI: `claude`, `opencode` or `kiro-cli`, signed in.
- git. For PRs and MRs: `gh` (GitHub) or `glab` (GitLab), authenticated.
- Optional: Chrome for the browser skill; VS Code ≥ 1.80 for the launcher.

### 9.2 Install

```bash
git clone https://github.com/ChristopherAlphonse/Alphonse.git ~/.alphonse
dest=~/.claude/skills            # or ~/.config/opencode/skills, or ~/.kiro/skills
mkdir -p "$dest"
ln -s ~/.alphonse "$dest/alphonse"
ln -s ~/.alphonse/browser "$dest/browser"
```

In each project, add `.planning/` and `.worktrees/` to `.gitignore`.

### 9.3 First run and daily use

1. In the project, ask the CLI: `/alphonse <request>` (OpenCode: `@alphonse <request>`).
2. The orchestrator runs `bin/job board`, which runs `tick setup` and starts the board. The reply begins with `http://127.0.0.1:PORT/?c=CODE` and a `stop it:` command.
3. Set the gate checks in `.planning/alphonse/config.json`, for example `"checks": {"test": "bun test", "lint": "bun run lint"}`. Setup detects a default for common stacks (`src/tick/install/detect-checks.ts`).
4. The orchestrator creates the job and starts `nohup bin/tick loop <harness> > .planning/alphonse/loop.log 2>&1 &`.
5. On the board: read and approve the spec; then review `pr-body.md` and click **Commit locally**; optionally click **Open PR/MR**.

### 9.4 Commands you will need

| Task                                    | Command                                                     |
| --------------------------------------- | ----------------------------------------------------------- |
| Show what setup would write             | `bin/tick print`                                            |
| Check installed policy against expected | `bin/tick check`                                            |
| Diagnose a harness                      | `bin/tick doctor [claude\|opencode\|kiro]`                  |
| One pass instead of a loop              | `bin/tick <harness>`                                        |
| List runnable work                      | `bin/job queue`                                             |
| See agent processes                     | `bin/job procs`                                             |
| See repeated harness failures           | `bin/job repeats`                                           |
| Retry a failed Open PR                  | `bin/job openpr <id>`                                       |
| Clean up worktrees and stale agents     | `bin/job cleanup`                                           |
| Stop the board                          | `bin/alphonse-stop` (the exact command is printed at start) |
| Stage timings                           | board chat: `times`                                         |

### 9.5 Troubleshooting

| Symptom                                                   | Likely cause                                               | Fix                                                                                                               |
| --------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Job shows `needs-human` with "audit log says …"           | `job.json` and `audit.log` disagree (an edit or a crash)   | Read the note. If legitimate, use **Restore audit history** on the board; otherwise investigate who edited state. |
| "audit.log was replaced or truncated since it was sealed" | The log file was replaced or cut short                     | **Restore audit history** after confirming what happened.                                                         |
| Job sits in a stage and never moves                       | No tick loop running for this project                      | Start the loop (section 9.3, step 4). A second loop exits on its own.                                             |
| "another tick loop is already running"                    | A loop holds `tick-loop.lock`                              | Expected. Find it with `bin/job procs`.                                                                           |
| `<harness> refused its login earlier`                     | The CLI is signed out                                      | Sign in, then `rm .planning/alphonse/run/auth-<harness>.block`.                                                   |
| Gate fails with "tests-kept"                              | The build changed or removed an existing test              | Add new tests instead; or name the path in `spec.md` and approve again.                                           |
| Gate fails with "protected paths touched"                 | The change edits CI, hooks, `.env`, `CODEOWNERS` and so on | Make that change by hand outside Alphonse, or add a reviewed exception to the floor list in code.                 |
| Board link says forbidden                                 | The board restarted (new session); the old link is dead    | Use the new link printed by `bin/job board`.                                                                      |
| Command blocked "is not on the allow list"                | The project uses a tool the policy does not list           | Add it to `policy/<harness>` and run `bin/tick install <harness>`. Never weaken a deny rule.                      |
| Browser: "not paired"                                     | No key, or the key was revoked                             | `bun browser/scripts/browse.ts pair`, then enter the code in the extension's options.                             |

### 9.6 Upgrading and rollback

- **Upgrade:** `git -C ~/.alphonse pull`. The next loop pass reinstalls policy files whose stamps changed. A running board detects its own code changing (`stale()`) and shows a stale notice; restart it with `bin/job board`.
- **Rollback:** `git -C ~/.alphonse checkout v<previous>`, then `bin/tick setup`. State files keep the same format across versions in this range.
- **Restoring Claude settings:** `.claude/settings.local.json.alphonse-backup` holds the original.

---

## 10. Engineering and quality

### 10.1 The check pipeline

`bun run check` runs, in order: the dashboard bundle freshness check, `oxfmt --check`, `oxlint`, type-aware `oxlint`, the `tsrs` type check, and `bun test src bin browser vscode dashboard`. `bun run ci:local` runs the same checks on Linux in Docker.

### 10.2 Tests

- 958 tests in 120 files, about 12,700 lines, beside the code they test (`*/test/`).
- Security-specific suites: `browser/scripts/test/security.test.ts` (static rules over shipped files), `browser/scripts/test/attack.e2e.test.ts` (attacks a running bridge and the real extension code), `src/board/server/test/security.test.ts`, the guard tests in `bin/guard-lib/test/`, and the integrity and oracle tests in `src/job/test/`.
- Behavioural contracts held by tests: the stage rules stay in the prompts (`src/tick/test/stage-rules.test.ts`); prompts share a cacheable prefix (`src/tick/test/run.test.ts`); a forged approval parks a job (`src/job/test/job.test.ts`); a weakened test fails the gate (`src/job/test/flow.test.ts`).

**Measured result for this snapshot:** 932 of 958 pass; all 26 failures are explained by the test container (section 10.4).

### 10.3 Conventions (`AGENTS.md`)

No comments unless they explain why; TSDoc on exports; named constants for every number; named compound conditions; the iteration construct matched to the operation; READMEs describe use only, with internals in `docs/`; Bun only; Conventional Commits enforced by `commitlint`.

### 10.4 Verification run for this document

Recorded in this repository at the time of writing:

`bun test src bin browser vscode dashboard`, Bun 1.4.4 on Linux, in a cloud container running as root:

```
932 pass
26 fail
Ran 958 tests across 120 files. [187s]
```

All 26 failures trace to the test environment, not the product:

| Failures                                                                        | Cause                                                                                                                                                                                     | Proof                                                                                                                        |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 24 in `browser/scripts/test/attack.e2e.test.ts`, plus `elevated.test.ts`        | The container runs as root, and the bridge **refuses to start elevated** by design (`refuseElevated` in `browser/scripts/shared/util.ts`), so every attack test timed out waiting for it. | Re-run as an unprivileged user: `attack.e2e.test.ts` and `elevated.test.ts` all pass.                                        |
| 1 in `src/lib/test/compat.test.ts` (`killGroup` stops a group and its children) | The container's PID 1 does not reap orphans, so killed children stay as zombies (state `Z`), and `pidAlive` uses `kill(pid, 0)`, which succeeds on a zombie.                              | A manual group kill in the same container left both children in state `Z`. On a normal host with a reaping init this passes. |

A minor finding follows from the last row: `pidAlive` treats a zombie as alive. That is harmless on normal hosts, but `job cleanup` could misreport stale agents inside containers without an init process (risk R13, fixed in PR #178).

Bun 1.4.4 was used here, one patch below the `engines` floor of 1.4.5; no failure traces to that.

---

## 11. Release and supply chain

| Train             | Workflow              | Tag          | Output                                                                              |
| ----------------- | --------------------- | ------------ | ----------------------------------------------------------------------------------- |
| Root package      | `release.yml`         | `v*`         | Source archive with build-provenance attestation, plus a GitHub release             |
| Browser extension | `browser-publish.yml` | `browser-v*` | GitHub release (the extension is loaded unpacked)                                   |
| VS Code extension | `vscode-publish.yml`  | `vscode-v*`  | Marketplace package via OIDC Trusted Publishing, plus a `.vsix` on a GitHub release |

Each train opens or updates a `release/*-next` PR, worked out by `scripts/ci/next-version.ts` from Conventional Commits (`feat` is minor; `fix`, `perf`, `refactor` and `revert` are patch; `!` or `BREAKING CHANGE` is major). Merging that PR publishes. Stale release PRs are closed automatically.

**Supply-chain controls.**

- Every action is pinned to a full commit SHA with a version comment, every checkout uses `persist-credentials: false`, every job has a timeout, and only the three release workflows may hold `contents: write`. `scripts/ci/validate-workflow-security.ts` enforces all of this.
- `bun install --frozen-lockfile --ignore-scripts` in CI: an exact lockfile, and no package lifecycle scripts.
- `bun audit`, an IOC scan (`scripts/ci/scan-supply-chain-iocs.ts`) and an advisory-source report (`supply-chain-watch.yml`), plus an NPMscan action (`npmscan.yml`).
- CodeQL for `actions` and `javascript-typescript`, weekly.
- Dependabot, weekly, for GitHub Actions and Bun (root and `vscode/`).
- `.github/SECURITY.md`: private vulnerability reporting, acknowledgement within 5 business days; only the latest release and `main` are supported.

---

## 12. Risk register and due-diligence findings

Severity reflects impact on an acquirer or an enterprise deployment. Each item names its evidence.

| ID  | Finding                                                                                                                                                                                                                                                                                                                                                         | Severity   | Evidence                                             | Recommendation                                                                                                                            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | **No sandbox for checks or reviewed code.** Reviewing an untrusted branch runs its code as the user.                                                                                                                                                                                                                                                            | High       | `ASSURANCE_CASE.md` T9; `gate.ts` `runCheck`         | Add an opt-in container runner for `checks`, defaulting to on for review jobs.                                                            |
| R2  | **Core engine is POSIX-only.** `flock` and process start-time reads go through libc and `/proc`, and `assertPosix` throws on Windows. Docs elsewhere describe Windows use (browser, guard notes).                                                                                                                                                               | Medium     | `src/lib/lock.ts`, `src/lib/compat.ts`               | State platform support plainly in user docs; for Windows, offer WSL or a lock built on `LockFileEx`.                                      |
| R3  | **CI runs only when a PR is labelled `factory`.** `ci.yml`, `validate-setup.yml`, `supply-chain-watch.yml` and `npmscan.yml` trigger on `pull_request: labeled`. CodeQL runs only on a weekly schedule. A PR merged without the label gets no CI.                                                                                                               | Medium     | `.github/workflows/*.yml`                            | **Fixed in PR #178**: the four workflows also run on `opened`, `synchronize` and `reopened`. CodeQL stays weekly to save Actions minutes. |
| R4  | **Single maintainer and code owner** (bus factor of 1).                                                                                                                                                                                                                                                                                                         | Medium     | `.github/CODEOWNERS`, `LICENCE`                      | Knowledge transfer (this document), a second code owner, recorded design decisions.                                                       |
| R5  | **Guard gaps:** PowerShell unmatched; `onFailure: block` not set (timeouts allow); no per-stage write scope on Claude Code; skill-injected commands.                                                                                                                                                                                                            | Medium     | `docs/guard-hooks.md` "Gaps on Claude Code"          | All four have known fixes listed there; prioritize `onFailure` (one line) and Claude write scopes.                                        |
| R6  | **Audit log is tamper-evident, not tamper-proof** against a process that bypasses the guard.                                                                                                                                                                                                                                                                    | Low–Medium | `src/lib/time.ts`; section 7.4                       | Acceptable for the stated threat model. For compliance, ship the log to an append-only remote store.                                      |
| R7  | **Documentation drift in places.** `docs/releases.md` says the workflow "creates the tag" on every releasable merge and that nothing is committed back, while `release.yml` uses a release-PR step first. `ASSURANCE_CASE.md` says CI "runs every check" without mentioning the label gate. `docs/stages.md` starts at `shape`, but the default route skips it. | Low        | Files named                                          | **Fixed in PR #178**: all three docs updated.                                                                                             |
| R8  | **Pre-release toolchain:** `tsrs 7.1.0-rc.1`.                                                                                                                                                                                                                                                                                                                   | Low        | `package.json`                                       | Pin to a stable release when available; `typecheck:reference` (`tsc`) is the fallback.                                                    |
| R9  | **Hard-coded model names** in the VS Code launcher and the Claude model list need a release to change.                                                                                                                                                                                                                                                          | Low        | `vscode/extension.js`, `src/board/engines/models.ts` | Move them to an `alphonse.model` setting.                                                                                                 |
| R10 | **Shallow history in this snapshot** (50 commits) and a changelog starting at 1.26.1, so early design history is not visible for diligence.                                                                                                                                                                                                                     | Info       | `git rev-parse --is-shallow-repository`              | Provide the full repository history to an acquirer.                                                                                       |
| R11 | **Comment posting is GitLab-only through an agent.** The agent-driven Post comments path uses Kiro with GitLab MCP tools; GitHub reviews fall back to a session doing it by hand.                                                                                                                                                                               | Info       | `src/board/engines/post.ts`, `SKILL.md`              | Add a GitHub path, or document the limit in user docs.                                                                                    |
| R12 | **Third-party runtime dependence on agent CLIs** whose flags and hook semantics change between versions (for example `--v3` for Kiro, hook events for Claude Code).                                                                                                                                                                                             | Info       | `docs/harnesses.md`, `tick doctor`                   | Keep `tick doctor` current; pin minimum CLI versions in docs.                                                                             |
| R13 | **`pidAlive` counts zombie processes as alive** (`kill(pid, 0)`), so in a container without a reaping init, cleanup may see dead agents as running.                                                                                                                                                                                                             | Low        | `src/lib/compat.ts`; section 10.4                    | **Fixed in PR #178**: `pidAlive` and `alive` read the process state and treat `Z` as gone.                                                |

### Strengths an evaluator should weigh

- A written assurance case with a threat model, CWE mapping and named mitigations, backed by tests.
- Human-only actions enforced by process structure, not by a secret an agent could read.
- Test-oracle protection (T10): an unusual and valuable control for agent-written code.
- Strict CI hygiene (SHA-pinned actions, no persisted credentials, provenance, OIDC publishing, a lifecycle-script-free install) enforced by a validator, not by convention.
- No runtime dependencies and no custom cryptography.
- Consistent behaviour across three agent CLIs.

---

## 13. Glossary

| Term          | Meaning                                                                                            |
| ------------- | -------------------------------------------------------------------------------------------------- |
| Job           | One unit of work (a feature, a review or a prove run) with its own folder, worktree and stage.     |
| Stage / node  | One step of a workflow, run by one fresh agent, defined in `nodes/*.json`.                         |
| Gate          | The engine step that runs the project's checks and records `GATE`, `TREE` and `REASON`.            |
| Harness       | The agent CLI that runs stages: Claude Code, OpenCode or Kiro.                                     |
| Orchestrator  | The user's interactive agent session that creates jobs and starts the loop; it does no stage work. |
| Tick / loop   | The unattended driver that runs stage passes.                                                      |
| Board         | The local web UI where humans see jobs and make decisions.                                         |
| Parked        | A job moved to `needs-human` because of a failure, a block or an integrity mismatch.               |
| Round         | One build-and-gate cycle; `max_rounds` limits them.                                                |
| Oracle        | The existing tests, treated as the judge that an agent must not weaken.                            |
| Fingerprint   | The git tree id of the worktree at gate time.                                                      |
| Seal          | The recorded device, inode and size of `audit.log`, used to detect replacement or truncation.      |
| Standing rule | A user rule added to every stage prompt in a project.                                              |
| Brief         | A user note for one stage of one job.                                                              |
| Handoff       | In the browser skill, giving a tab back to the human for sign-in or payment until they finish.     |

---

## 14. Evidence index

| Topic                        | Primary files                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| Orchestrator contract        | `SKILL.md`                                                                                        |
| Stage rules                  | `nodes/rules.md`, `nodes/*.json`, `nodes/catalog/*.json`, `skills/`                               |
| Job state and audit          | `src/job/state.ts`, `src/lib/time.ts`, `src/job/logic/integrity.ts`, `src/job/logic/enforce.ts`   |
| Gate and test protection     | `src/job/commands/gate.ts`, `src/job/logic/oracle.ts`, `src/lib/config.ts`                        |
| Human-only actions           | `src/job/commands/shared.ts`, `src/board/server/routes-post.ts`                                   |
| Board security               | `src/board/server/security.ts`, `pages.ts`, `handler.ts`, `src/board/process/lifecycle.ts`        |
| Guard and policy             | `bin/guard.ts`, `bin/guard-lib/`, `policy/`, `src/tick/core/policy.ts`, `src/tick/files/guard.ts` |
| Harness adapters             | `src/tick/files/agents.ts`, `src/tick/run/`, `docs/harnesses.md`, `docs/guard-hooks.md`           |
| Browser                      | `browser/`, `docs/browser.md`, `docs/browser-security.md`                                         |
| VS Code                      | `vscode/extension.js`, `vscode/package.json`, `vscode/README.md`                                  |
| CI, release and supply chain | `.github/workflows/`, `scripts/ci/`, `.github/dependabot.yml`, `docs/releases.md`                 |
| Privacy guards               | `.githooks/`, `scripts/check-private-*`, `scripts/check-commit-message`                           |
| Formal security argument     | `ASSURANCE_CASE.md`                                                                               |
