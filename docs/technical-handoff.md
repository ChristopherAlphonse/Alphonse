# Alphonse technical guide

Alphonse runs AI coding agents through fixed stages and moves a job forward only when a file or a command’s output shows the stage is done. You keep the decisions that matter. This guide covers what Alphonse does, how it’s built and secured, why it’s built that way, how to run it, and its known risks. Start with the overview below, then pick a page from the sidebar.

Every claim names the file that backs it, and anything inferred from the code is marked as inferred. The guide describes version `1.43.1` of the root package, `0.3.0` of the VS Code extension and `1.31.0` of the browser extension, December 2026.

## Alphonse at a glance

**What it does.** A developer asks for a feature, a code review, an acceptance check or a security audit, and Alphonse breaks the work into fixed stages (shape, spec, build, gate, review, polish, ship, and repair when the gate fails). It runs each stage with a fresh agent in an isolated git worktree and moves the job forward only when a file or a command’s output proves the stage is done. A local web board shows every job, and the human makes the decisions that matter: approving the spec, committing, unblocking, posting review comments and merging.

**Who it is for.** Teams and individual engineers who already use an agent CLI (Claude Code, OpenCode or Kiro) and want the agent’s output to arrive as reviewed, tested, committed branches with PR/MR bodies.

**How it keeps agents honest.**

- **Stages advance on evidence.** An agent saying “done” changes nothing. A stage advances only on a status line in its own file, a passing gate command, or a human click (`src/job/logic/justify*.ts`, `src/job/commands/gate.ts`).
- **The human keeps the irreversible decisions.** Spec approval, local commit and unblock can only come from the board’s own process. The CLI refuses them (`src/job/state.ts` `isHuman`, `src/job/commands/shared.ts` `humanOnly`).
- **Every state change is logged.** Every state change is appended to an audit log. Job state is rebuilt from that log and compared on every move, and a mismatch parks the job (`src/job/logic/integrity.ts`, `src/job/logic/enforce.ts`).
- **Agents cannot weaken the tests that judge them.** The gate fails a job that deletes, edits or skips an existing test unless the human-approved spec names that path (`src/job/logic/oracle.ts`).
- **One engine, three agent CLIs.** The same policy, guard and stage rules drive Claude Code, OpenCode and Kiro (`src/tick/`, `policy/`).
- **Everything runs locally.** No server, account, telemetry or cloud component of its own. Everything runs on the developer’s machine, and the board listens only on `127.0.0.1`.

**Shape of the codebase.** About 24,000 lines of TypeScript and JavaScript in production code and 12,700 lines of tests (958 tests in 127 files), all run with Bun. BSD-2-Clause licence, a single maintainer, 28 releases recorded in `CHANGELOG.md` (1.26.1 to 1.43.1).

**Add-ons.**

- **[Browser skill](browser-skill.md)** (`browser/`): lets agents drive tabs in the user’s own signed-in Chrome, through a paired extension with mutual authentication and user-controlled restrictions.
- **[VS Code extension](vscode-extension.md)** (`vscode/`): a one-keystroke launcher that opens the user’s agent CLI in an editor tab with the Alphonse skill loaded.

**Key risks** (detail in [the risk register](risks.md)): check commands and agent passes run in an `srt` sandbox that still allows reads of the home folder outside credential stores, except in Claude Code and OpenCode reviews; the core engine is POSIX-only (it uses `flock` through libc), so native Windows is unsupported outside the browser tool; CI runs only when a PR is labelled; there is one maintainer and one code owner; and the guard has documented gaps around PowerShell and hook failure modes.
