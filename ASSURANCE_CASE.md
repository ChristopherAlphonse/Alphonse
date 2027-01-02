# Security Assurance Case

This case argues that Alphonse, a TypeScript job engine that runs on Bun, keeps agents from advancing, approving or committing work without evidence. It rests on the engine in `src/job/`, the board in `src/board/`, the guard in `bin/guard`, the policy in `policy/` and `src/tick/`, the continuous integration (CI) workflows and the tests in this tree.

## Threat model

This section lists what Alphonse is, who acts on it, and where untrusted input crosses into trusted code.

### System description

`alphonse` is a local job engine plus stage skills that:

1. Create a job from a request and keep stage state in `.planning/alphonse/jobs/<id>/job.json`.
2. Move a job only when a stage artifact or command output proves readiness; an agent saying “done” changes nothing.
3. Run stage agents in a private git worktree on the job's branch, leaving the user's own checkout untouched.
4. Run the project's own `checks` command at gate and record a tree fingerprint with the result.
5. Let the user approve the spec, commit locally and unblock from a loopback-only board; the only agent that may commit or push is the optional `commit-push` stage, on its job's own branch.
6. Record every state change in `.planning/alphonse/audit.log` with the actor.
7. Never merge or approve a pull request or merge request. Force pushes, ref deletion and hook bypasses are blocked by policy.

### Actors

Seven parties touch a job, and each gets a different level of trust.

| Actor                         | Trust level                                                                                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Local user                    | Trusted; chooses the repository, harness, config, board buttons and remote rules                                                               |
| Alphonse engine (`bin/job`)   | Trusted as the only state writer; cross-checked against its own audit log                                                                      |
| Stage agent or skill          | Semi-trusted; runs with the user's permissions, writes in the job worktree or job folder, and only as a `commit-push` stage can commit or push |
| Host coding harness           | Semi-trusted; enforces tool policy; its trust-all modes are still covered by the guard hook                                                    |
| Board server                  | Trusted only for loopback requests; human actions need a session cookie, a custom header and an in-memory key                                  |
| Job repository and its checks | Untrusted input and code execution; may come from a branch under review                                                                        |
| Git remote                    | Semi-trusted; Alphonse does not force push, and branch protection is outside Alphonse                                                          |

### Trust boundaries

Each boundary below is a place where input must be checked before it changes state.

1. **Agent to `bin/job`**: stage files and CLI calls are untrusted input. `cmdAdvance` checks legal transitions, `justify` checks the stage artifact, and `enforce` parks a job when state disagrees with the audit log (`src/job/`).
2. **Harness tool call to the machine**: shell text and edit targets are checked by the harness policy and `bin/guard`. Deny beats ask, ask beats allow, an unnamed command is blocked, and the guard fails closed on anything it cannot parse.
3. **User checkout to job worktree**: the job works in its own worktree. `worktreeProblems` detects a detached HEAD, the wrong branch or a reviewer editing tracked files, and parks the job.
4. **Board to engine**: `isHuman` is true only in a board request. `hostOk`, `sessionOk` and `trusted` require a loopback host, session cookie and custom header; the approval key lives only in memory (`src/job/`, `src/board/server/`).
5. **Worktree to remote**: the sandbox lets only the `commit-push` stage write a branch, its job's own, and reach the remote. Force pushes, `+ref`, `:ref`, `--delete`, `--mirror` and hook bypass flags are denied in `policy/` and checked again by `bin/guard`.
6. **Gate to project checks**: the user's `checks` command runs repository code on the host inside the `srt` agent sandbox ([docs/sandbox.md](docs/sandbox.md)) unless `sandbox.enabled` is false. The gate records `GATE`, `TREE` and a reason so a later commit must match the checked tree.

## Threat summary

Ten threats (T1 to T10) cover state forgery, destructive commands, drift, board abuse and untrusted code. Each row names the code that mitigates it.

| ID  | Threat                                            | Mitigation                                                                                                                                                                                                                                                                          |
| --- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | Agent advances a stage without evidence           | `cmdAdvance`, `justify` and the `from_*` checks need the stage's status line or file; `from_spec` also needs a human approval and a matching spec hash (`src/job/`)                                                                                                                 |
| T2  | Agent forges approval or commit                   | `isHuman` is board-only; `auditedState` and `integrityProblems` cross-check approval, commit and stage; a forged approval parks the job instead of opening a worktree (`src/job/`, `src/job/test/job.test.ts`)                                                                      |
| T3  | Destructive git command or hook bypass            | `policy/` denies force pushes, ref deletion, history rewrites and hook bypass flags; `bin/guard` reads push words itself; `bin/tick` installs missing policy before an unattended pass (`policyGaps`, `src/tick/core/gaps.ts`)                                                      |
| T4  | Worktree drift or reviewer edits                  | `makeWorktree` isolates the stage; the guard blocks a job agent from reading, writing or merging another job's worktree or branch (`bin/guard-lib/peers.ts`); `worktreeProblems` compares the branch and reviewed commit; `enforce` parks the job and logs a violation (`src/job/`) |
| T5  | Protected path or unchecked code reaches a commit | `protectedHits` fails the gate; `cmdGate` records `GATE` and `TREE`; `cmdCommit` needs `GATE: PASS`, the same fingerprint, no protected hits and non-empty `commit.md` (`src/job/`)                                                                                                 |
| T6  | Board session or button abuse                     | CLI refuses `approve`, `commit` and `unblock`; the board needs a loopback host, cookie and custom header; keys are random and in memory (`src/board/server/`)                                                                                                                       |
| T7  | Review edits code or posts without consent        | Reviews read the exact reviewed commit; drift parks the job; `nodes/review.json` states the read-only rule and `SKILL.md` the never-post rule; `src/tick/test/stage-rules.test.ts` fails if either stage rule leaves the prompts                                                    |
| T8  | Audit log or state is rewritten                   | `audit` records actor, action, job and detail; `auditedState` rebuilds state from the log; mismatches park the job (`src/job/`)                                                                                                                                                     |
| T9  | Untrusted repository code runs during checks      | Checks run in the `srt` sandbox: writes only to the worktrees, job state and git folder, no credential-store reads, network to listed hosts only. `checks` is user-owned and the gate binds its result to a tree fingerprint                                                        |
| T10 | Agent weakens the tests that judge its own change | `oracleProblems` fails the gate when a job deletes a test file, removes or changes a line in an existing test, or adds a skip or only marker; only a path named in the human-approved spec is exempt (`src/job/logic/oracle.ts`, `src/job/test/flow.test.ts`)                       |

## Secure design principles

The table maps seven security design principles to the choices Alphonse makes.

| Principle                   | How applied                                                                                                                                                                                                                                                    |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Least privilege             | The allow list admits plain git add, commit and push plus checks and quality tools, and the sandbox refuses a commit or push from any stage but `commit-push`. Spec approval, board commit and unblock are human-only. Kiro stages get per-stage write scopes. |
| Fail-safe defaults          | An unnamed command is blocked; deny beats ask; the guard blocks what it cannot parse; integrity mismatches park the job; an unattended pass installs any missing policy before it starts.                                                                      |
| Complete mediation          | Every advance, gate and commit calls `enforce`; every harness tool call passes the guard; protected paths are checked at both gate and commit.                                                                                                                 |
| Economy of mechanism        | `bin/job` is the only writer of `job.json`; one append-only audit log is the cross-check; the fingerprint uses a scratch index so the real index is untouched.                                                                                                 |
| Separation of privilege     | The engine owns state, the user owns approvals, commit buttons, unblock and merging pull requests, the harness owns tool enforcement, and the remote owns branch protection.                                                                                   |
| Least common mechanism      | Each job gets its own worktree; the board key lives only in memory; stage agents do not share a writable session.                                                                                                                                              |
| Psychological acceptability | The board shows stage cards and reasons; a parked job names the mismatch in its note; `audit.log` answers what happened and who did it.                                                                                                                        |

## Countermeasures against common weaknesses

The table maps seven Common Weakness Enumeration (CWE) entries to what Alphonse does about each. Two are mitigated, four are partial and one is not mitigated by design.

| Weakness                                                            | Applicability                                                                                     | Countermeasure                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CWE-78 OS Command Injection                                         | Shell commands from agents are text, and patterns cannot see what a permitted script does inside. | Partial. `policy/` denies destructive forms, `bin/guard` splits operators and substitutions and reads push words, and `bin/tick` checks policy before a pass. Shell redirection and inner script behaviour remain outside the pattern's view.                                                                                   |
| CWE-22 Path Traversal                                               | Edit tools and reviewers can target paths outside the intended worktree.                          | Partial. The guard's `no_write` and `write_only` rules check real paths for harness edit tools; worktrees and integrity checks catch tracked-file drift. An agent running as the user and shell redirection are not confined by these checks.                                                                                   |
| CWE-287 Improper Authentication                                     | Board buttons are powerful and must not be reachable from the CLI or a cross-site page.           | Mitigated for the board. `isHuman` is set only by a board request; the board needs a loopback host, session cookie and custom header; the approval key is in memory. A process already running as the user is outside this boundary.                                                                                            |
| CWE-863 Incorrect Authorization                                     | An agent must not approve its own spec, unblock itself or merge a pull request.                   | Mitigated for alphonse state. `humanOnly` guards approval, commit and unblock, and the audit log cross-checks them. Opening a pull request is allowed; merging is outside alphonse and stays user-owned.                                                                                                                        |
| CWE-494 Download of Code Without Integrity Check                    | Some allowed build tools restore packages, and the guard sees only the outer command.             | Partial. Network-writing commands such as `curl -X POST` and `aws s3 rm` are denied, but allowed build and test tools may restore dependencies. Dependency pinning is the project's responsibility.                                                                                                                             |
| CWE-829 Inclusion of Functionality from an Untrusted Control Sphere | Running a project's `checks` or reviewing an untrusted branch executes code on the host.          | Partly mitigated: checks and agent passes run in the `srt` sandbox ([docs/sandbox.md](docs/sandbox.md)), which still lets them read the home folder outside the credential stores, except in a review on Claude Code or OpenCode, where the home folder is hidden. The user owns `checks` and chooses which branches to review. |
| CWE-1104 Vulnerable Components                                      | Alphonse has JavaScript dependencies pinned in `bun.lock`.                                        | Partial. `bun.lock` pins dependencies, CI installs with `--frozen-lockfile --ignore-scripts`, Dependabot opens weekly updates for direct dependencies, and `bun audit` plus an indicator of compromise (IOC) scan run in `supply-chain-watch.yml`.                                                                              |

`bin/guard` checks command text, not the behaviour inside a permitted script. A lint script that runs `--fix`, `bundle exec rubocop -A`, and build tools that use the network are visible only as the outer command.

## Automated verification

Continuous integration (CI) runs every check below. The pull request workflows (`ci.yml`, `validate-setup.yml`, `supply-chain-watch.yml` and `npmscan.yml`) run only on a pull request labelled `factory`: adding the label starts them, and a push to a labelled pull request runs them again. A pull request without the label gets no CI, so label it before merging. `npmscan.yml` runs only when `package.json` changes. `supply-chain-watch.yml` also runs daily on `main`. CodeQL runs weekly rather than on each pull request, to save Actions minutes. The local `bun run check` runs the first check.

| Check                 | Tool                                                                                                            | When                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Full check            | `bun run check` (dashboard build, `oxfmt`, `oxlint`, type-aware lint, `tsrs` typecheck, `bun test src browser`) | Local and CI (`ci.yml`) |
| Workflow security     | `scripts/ci/validate-workflow-security.ts`                                                                      | CI                      |
| Static analysis       | CodeQL (`codeql.yml`)                                                                                           | CI, weekly              |
| Dependency advisories | `bun audit`, IOC scan and advisory-source report (`supply-chain-watch.yml`, `npmscan.yml`)                      | CI, daily               |
| Dependency updates    | Dependabot for `bun` and `github-actions` (`.github/dependabot.yml`), weekly                                    | Scheduled               |
| Install safety        | `bun install --frozen-lockfile --ignore-scripts`                                                                | CI                      |

This case was updated by reading the code and workflows, not by running `bun run check`; the table above says what CI runs.
