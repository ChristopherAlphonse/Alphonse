# Alphonse: technical doc and due diligence

Alphonse is a local software factory for AI coding agents: it splits work into fixed stages, runs each stage with a fresh agent, and moves a job forward only on evidence, while you keep the decisions that matter. This guide explains what Alphonse is, how it’s built and secured, why each major decision was made, how to run it, and the risks a buyer or reviewer should weigh. Start with the executive summary below, then open the page for the topic you need.

Every claim names the file that backs it. Where a statement is an inference rather than something the code or history proves, it says so. Snapshot: version `1.43.1` of the root package, `0.3.0` of the VS Code extension and `1.31.0` of the browser extension, December 2026.

## Pages in this guide

Each topic has its own page. Read them in order for the full picture, or jump to the one you need.

| Page                                                          | What it covers                                                                          |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [The problem Alphonse solves](problem.md)                     | The five failure modes of AI coding agents and what Alphonse does about each.           |
| [Workflows and why each exists](workflows.md)                 | The Build, Code review and Prove boards, stage by stage, and what stays with the human. |
| [System architecture](architecture.md)                        | Component map, runtime processes, one stage pass step by step, and the stack.           |
| [The tick loop](tick-loop.md)                                 | What one tick does, how agent passes start and stop, every `bin/tick` command.          |
| [Component deep dives](components.md)                         | Each part of the codebase: its role, key modules and design choices.                    |
| [Data and state](data-and-state.md)                           | Every state file, who writes it, how sensitive it is, and what leaves the machine.      |
| [Locking with flock](locking.md)                              | How Alphonse stops two processes changing the same state, and every lock file.          |
| [Security architecture](security.md)                          | Threat model, cryptography inventory, authentication, audit integrity and known gaps.   |
| [Decision records: pros, cons and alternatives](decisions.md) | Seventeen design decisions with evidence, pros, cons and alternatives.                  |
| [Operations runbook](operations.md)                           | Requirements, install, daily use, commands, troubleshooting and upgrades.               |
| [Engineering and quality](quality.md)                         | The check pipeline, test suites, conventions and the measured test run.                 |
| [Release and supply chain](supply-chain.md)                   | The three release trains and the controls on CI and dependencies.                       |
| [Risk register and due diligence findings](risks.md)          | Every due diligence finding with severity, evidence and fix, plus strengths.            |
| [Glossary](glossary.md)                                       | Definitions of the terms used across this guide.                                        |
| [Evidence index](evidence.md)                                 | The files that back each topic.                                                         |

## Executive summary

**What it is.** Alphonse is a local “software factory” for AI coding agents. A developer asks for a feature, a code review or an acceptance check, and Alphonse breaks the work into fixed stages (shape, spec, build, gate, review, polish, ship). It runs each stage with a fresh agent in an isolated git worktree and moves the job forward only when a file or a command’s output proves the stage is done. A local web board shows every job, and the human makes the decisions that matter: approving the spec, committing, unblocking, posting review comments and merging.

**Who it is for.** Teams and individual engineers who already use an agent CLI (Claude Code, OpenCode or Kiro) and want the agent’s output to arrive as reviewed, tested, committed branches with PR bodies, not as unverified chat claims.

**What makes it different.**

- **Evidence over assertion.** An agent saying “done” changes nothing. A stage advances only on a status line in its own file, a passing gate command, or a human click (`src/job/logic/justify*.ts`, `src/job/commands/gate.ts`).
- **The human keeps the irreversible decisions.** Spec approval, local commit and unblock can only come from the board’s own process. The CLI refuses them (`src/job/state.ts` `isHuman`, `src/job/commands/shared.ts` `humanOnly`).
- **Tamper-evident state.** Every state change is appended to an audit log. Job state is rebuilt from that log and compared on every move, and a mismatch parks the job (`src/job/logic/integrity.ts`, `src/job/logic/enforce.ts`).
- **Agents cannot weaken the tests that judge them.** The gate fails a job that deletes, edits or skips an existing test unless the human-approved spec names that path (`src/job/logic/oracle.ts`).
- **One engine, three agent CLIs.** The same policy, guard and stage rules drive Claude Code, OpenCode and Kiro (`src/tick/`, `policy/`).
- **Local-first.** No server, account, telemetry or cloud component of its own. Everything runs on the developer’s machine, and the board listens only on `127.0.0.1`.

**Shape of the codebase.** About 24,000 lines of TypeScript and JavaScript in production code and 12,700 lines of tests (958 tests in 120 files), all run with Bun. MIT licence, a single maintainer, 28 releases recorded in `CHANGELOG.md` (1.26.1 to 1.43.1).

**Add-ons.**

- **Browser skill** (`browser/`): lets agents drive tabs in the user’s own signed-in Chrome, through a paired extension with mutual authentication and user-controlled restrictions.
- **VS Code extension** (`vscode/`): a one-keystroke launcher that opens the user’s agent CLI in an editor tab with the Alphonse skill loaded.

**Key risks for a buyer** (detail in [the risk register](risks.md)): there is no sandbox for the project’s own check commands (a documented design limit); the core engine is POSIX-only (it uses `flock` through libc), so native Windows is unsupported outside the browser tool; CI runs only when a PR is labelled; there is one maintainer and one code owner; and the guard has documented gaps around PowerShell and hook failure modes.
