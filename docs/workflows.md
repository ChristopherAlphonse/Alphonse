# Workflows and why each exists

Alphonse has four workflows. Three have their own board (Build, Code review and Security audit); Prove runs from the command line. Build takes an idea to a committed branch, Code review turns a diff into verified findings, Prove runs finished work for real, and Security audit checks a whole project for exploitable flaws. This page lists each workflow’s stages, why each stage exists, the board chat, and the decisions that only a human can make.

A user opens a project in an agent CLI and types `/alphonse <request>` (Claude Code, Kiro) or `@alphonse <request>` (OpenCode). The first call sets the project up and returns a board link. There are four workflows, and each one except Prove has a board.

## Build (Feature board)

**Purpose.** Take an idea to a reviewed, committed local branch with a PR body.

**Default order** (`src/job/pipeline/pipeline.ts` `BASE_ORDER`): `shape → spec → build → [gate] → build-review → polish → [gate] → ship → ready`.

| Stage          | What it does                                                                                                                                                        | Model tier                           | Why it exists                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `shape`        | Clarifies the request, or rejects it with `rejection.md`.                                                                                                           | small                                | Stops a vague or bad request before any spec or code is written.                                                     |
| `spec`         | Writes `spec.md`: decisions, behaviour, non-goals, acceptance criteria, a “Done means” line.                                                                        | **large**                            | The spec is the contract. It is the one stage where reasoning quality pays for itself, so it gets the largest model. |
| _human_        | **Approve spec** on the board. Its SHA-256 is recorded, and any later edit cancels the approval.                                                                    | -                                    | Nothing is built until a human agrees on what “done” means.                                                          |
| `build`        | Implements the tasks in a private worktree, ticking `tasks.md`, and reports with `job status`.                                                                      | small                                | Smaller models are cheap and fast once the spec removes ambiguity.                                                   |
| `gate`         | Runs the project’s `checks`, plus tests-touched, tests-kept, checks-kept and optional coverage.                                                                     | (engine)                             | A command’s exit code decides the result.                                                                            |
| `repair`       | Runs only when the gate fails. Reads `round-N/repair.md` (the failing checks, their logs and the change so far), fixes the cause, then the job returns to the gate. | small, mid when a failure comes back | A retry needs the failure and the diff, not the whole build brief.                                                   |
| `build-review` | One fast reviewer gives `VERDICT: PASS` or `CHANGES` (verified blockers only).                                                                                      | small                                | Catches defects before polish, without the cost of a full review panel.                                              |
| `polish`       | Applies code-quality rules, then the job returns to the gate.                                                                                                       | small                                | Keeps style and comment hygiene out of the build stage’s focus.                                                      |
| `ship`         | Writes `pr-body.md`. It never commits.                                                                                                                              | small                                | The PR body is the hand-off artifact. Its `Title:` line becomes the commit message.                                  |
| _human_        | **Commit locally** on the board, or a plain `git commit`.                                                                                                           | -                                    | The human decides when code lands on the branch.                                                                     |

**Routes** (`src/job/commands/create.ts`, `src/job/logic/workflow.ts`):

- `--quick`: only `spec → build → ship`. It keeps the spec approval and the gate, and skips the rest. For small, clear fixes.
- _default_ (“lean”): skips `shape`.
- `--full`: includes `shape`. For unknown designs or causes.

**Optional catalog stages** (`nodes/catalog/`), added from the board chat: `architecture-review` (mid tier), `qa-review`, `test-review`, `amend` (a one-line plan change) and `commit-push`.

**An optional stage placed after `build` can send the work back.** It runs `job status <id> REWORK <path:line what is wrong>`, for a verified blocker or major finding only, and the engine refuses a reason that cites no `path:line`. The finding goes into `lessons.md`, the job returns to `build`, and it passes the gate and polish again. Each return uses a round, so an endless loop parks the job. A stage placed before `build` cannot do this, because it would skip the spec approval, and optional stages in the other workflows cannot either: those are read-only.

**Polish is skipped when there is nothing to clean** (`src/job/logic/polish-check.ts`). The engine reads the lines the job added. A comment in source or tests, a number with no name in source, or a condition in source that joins three or more parts runs the agent. With none of those, and a worktree that is still exactly what the gate passed, the job moves to the stage after polish, and `audit.log` records `polish-skip`. The check reads text, not syntax, so it misses some cases, such as a number inside a template string.

**Repair** (`src/job/logic/repair.ts`) is an engine stage like the gate: it is in no order, so it cannot be moved or removed. It uses build's `stage_skills` and user note unless it has its own. A failure counts as the same one when its check and first error lines match an earlier round's, ignoring paths and numbers. OpenCode's stage agents name no model, so on OpenCode a repeated failure runs on the same model.

A stage that fails `max_rounds` times (default 6) parks the job as `needs-human`, and the user clicks **Unblock**.

## Code review (Code review board)

**Purpose.** Turn a branch (`review A..B`) into verified findings and paste-ready comments. **Read-only**: it never writes code and never posts unless the user clicks **Post comments**.

**Order:** `scope → review → reconcile → verify → report → ready`.

- `scope` maps the diff and its boundaries.
- `review` runs the `code`, `qa`, `test` and `security` reviewer roles, plus `architecture` when routed. Security runs on every diff: a short list of questions (`skills/security-review/references/diff.md`), and a deep trace from input to sink when the diff touches a sensitive path such as auth, sessions or secrets. An investigate job has no diff, so it has no security role.
- `reconcile` merges the reviewers’ findings and holds the enterprise checklist once.
- `verify` re-checks findings against the code.
- `report` writes `report.md` and `comments.md`.

**Why it is shaped this way.** Several narrow reviewers find more than one broad reviewer, but they also produce duplicates and false positives. Reconcile and verify exist to remove both before a human reads anything. The worktree is checked out detached at the reviewed commit, and any edit to tracked files parks the job (`src/job/logic/integrity.ts` `worktreeProblems`).

Reviewers apply the [review standard](review-standard.md): a finding needs evidence, impact, root cause and a smallest fix, and with no concrete consequence there is no finding.

**Investigate mode** (`--investigate`) is a review with no diff: a question about the project (“how good is the contrast of our themes?”) answered read-only.

## Prove

**Purpose.** Run finished work for real and record `STATUS: PASS` or `FAIL` in `uat.md`. One stage, read-only. It has no board: start it with `job create <id> <title> --prove` and read `uat.md` in the job folder. `PASS` ends the job at `ready` and `FAIL` ends it at `failed`, so a failed check never counts as ready. A check that cannot run writes `blocked.md`, and the job waits for you.

**Why.** Unit tests prove code paths. Acceptance proves the feature works as a user would use it. Keeping it separate means it can be run on work Alphonse did not build.

## Security audit (Security audit board)

**Purpose.** Find flaws an attacker could use in a whole project, prove them, and plan the fixes. **Read-only**: it reads one commit (`--security [ref]`, `HEAD` by default) in a detached worktree, and an edit to a tracked file parks the job, as in a review.

**Order:** `threat-map → audit-access → audit-payments → audit-input → audit-infra → audit-ai-files → audit-logic → audit-hardening → trace-flows → challenge → follow-up → disprove → investigate → attack-test → remediate → audit-report → ready`.

| Stage             | What it does                                                                                         | Model tier |
| ----------------- | ---------------------------------------------------------------------------------------------------- | ---------- |
| `threat-map`      | Maps entry points, trust boundaries, ownership, money and sensitive data.                            | mid        |
| `audit-access`    | Access control, authentication and private data exposure.                                            | mid        |
| `audit-payments`  | Payments, webhooks and race conditions.                                                              | mid        |
| `audit-input`     | Input trust, injection, XSS, CSRF and CORS.                                                          | mid        |
| `audit-infra`     | Rate limits, supply chain, private caching and denial of service.                                    | mid        |
| `audit-ai-files`  | Prompt injection and file uploads.                                                                   | mid        |
| `audit-logic`     | Business rules, limits, status changes and calculations.                                             | mid        |
| `audit-hardening` | Cryptography, misconfiguration, integrity, error handling, logging and alerting.                     | mid        |
| `trace-flows`     | Follows each entry point end to end, in every category, without seeing the lanes' results.           | **large**  |
| `challenge`       | Tries to break every ruling of the lanes, above all each `passed`.                                   | **large**  |
| `follow-up`       | Settles every lead of the map, the lanes and the second look: a finding, or closed at a `path:line`. | mid        |
| `disprove`        | A fresh agent tries to disprove every finding: `CONFIRMED`, `DROPPED`, `UNVERIFIABLE`.               | **large**  |
| `investigate`     | Settles every `UNVERIFIABLE` ruling and new lead. May ask the user once.                             | **large**  |
| `attack-test`     | Runs the attack behind each confirmed finding against a local copy with fake data.                   | mid        |
| `remediate`       | Orders the fixes, each with a regression test and a Feature job title. Changes nothing.              | mid        |
| `audit-report`    | Writes the counts, findings, coverage and assessment.                                                | mid        |

**Why it is shaped this way.** One agent asked to check 23 categories skims most of them. Each lane is a fresh agent that loads one reference file from `skills/security-review/references/`. Finding and checking are separate agents, because an agent defends what it wrote. `disprove` only tests findings, so two stages test the silence: a lane searches by category and `trace-flows` by path, so each sees what the other's cut hides, and `challenge` has to attack every `passed` before it counts. Fixing is a separate Feature job, so it gets the spec approval, the gate and the test requirement.

**What the engine refuses** (`src/job/logic/audit-check.ts`, `audit-format.ts`). An agent's claim is not enough to leave a stage:

- `threat-map.md` must list every file that takes input. The engine finds those of common frameworks itself (`audit-entries.ts`), and each lane needs a `[read]` line for every entry point the map gave it.
- A lane must rule on each of its categories once. `passed` must cite a `path:line` that exists in the audited commit.
- A finding must cite a real line and fill in all nine fields, one of them its CWE. A heading that does not parse is refused, never skipped.
- `trace-flows.md` must have a `[traced]` line for every entry point, and for every line the engine itself finds risky (`audit-spots.ts`), such as a shell call, raw HTML or a disabled certificate check.
- `challenge.md` must rule on every category once. `held` cites the line that stopped the attack, and `broken` names its new finding.
- Text under a heading such as Notes, Unknown or Not reviewed must be a `[lead]` line, and a later stage must settle every lead.
- `verified.md` must hold exactly one ruling per finding, and none for a finding that does not exist.
- `investigated.md` must end every `UNVERIFIABLE` finding and every lead from `disprove` as `CONFIRMED` or `DROPPED`.
- A quote under a ruling in `verified.md` or `investigated.md` must cite real lines and hold at most 10. A ruling without a quote is accepted, so older audits can move on.
- `attacks.md` must hold one result per confirmed finding, and cite the test that was run. A `REFUTED` finding leaves the report.
- `remediation.md` must plan every confirmed finding once.
- The counts and coverage in `report.md` must match the rulings. A confirmed critical or high finding rules out the two better assessments, and `PASSED REVIEWED CONTROLS` needs no confirmed finding. `UNREAD` counts the source files no stage says it opened, and `PASSED REVIEWED CONTROLS` needs it to be 0. No category may be open, and the report may hold no section of open items.

- `report.md` must have one line for each OWASP Top 10 2025 category. Its status follows from the evidence: `findings` when a confirmed finding falls under it, `not-applicable` only when every audit category behind it is, and otherwise `passed`.

These checks prove that a cited line exists and that the files agree. They cannot prove that an agent understood the line, which is what `disprove` is for.

`job audit-check <id>` prints every problem at once. Each stage agent runs it before it finishes, because the loop holds a job after two refused passes.

**Questions for the user.** Some facts are not in the code, such as a dashboard setting. `investigate` writes them in `questions.md` and the job waits. Fill in the `Answer` lines on the board and click **Continue the audit**. It asks once: a blank answer counts as the unsafe case, so the finding is confirmed and gets a fix.

**Every stage stays.** No built-in audit stage can be removed, because its categories would go unreviewed. A project with no payments keeps `audit-payments`, which reports `not-applicable`. A `pipeline.json` saved before a stage existed, or without a lane, gets the missing stages back when it is read.

**OWASP Top 10 2025.** `src/job/logic/owasp-2025.json` holds the 249 CWEs that OWASP maps to its ten categories, and the audit categories behind each. A finding counts by its CWE, or by its audit category when OWASP does not map that CWE. Each one is named in the checklist of an audit category, and `security-audit.test.ts` fails when one is not. When OWASP publishes a new list, replace the file and that test names what is missing.

**What this does not prove.** Every entry point, category and lead gets an answer, but an agent can still miss a flaw in code it read, and an entry point of an unusual framework is only listed if `threat-map` finds it. A `NOT-RUNNABLE` attack means the finding rests on reading, and the report says so.

**CLIs.** The stages, checks and files are the same on Claude Code, Kiro and OpenCode. OpenCode's stage agents name no model, so there every stage, `disprove` included, runs on the one model the user chose.

**Pushes stay open.** The guard refuses a push to a branch under review. An audit names a commit and no branch, so work on the branch goes on while it runs.

## Board chat (Alphonse Bot)

A chat bar on the board, defined in `board-agent.md`, answers questions about Alphonse and makes a small set of changes: stage notes (`brief`), standing rules, editing a job’s markdown files, starting a job, and **proposing** pipeline changes, which the board then applies. It cannot approve, commit, unblock, advance stages or edit code. It runs on the cheapest model of the chosen engine (`haiku`, low effort) (`src/board/engines/ask.ts`).

## What stays with the human

From `README.md` and enforced in code:

| Decision                | Enforced by                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------- |
| Approve spec            | `humanOnly()`; the approval is valid only while `spec.md` matches the recorded SHA-256. |
| Commit locally (button) | `humanOnly()`; `cmdCommit` needs `GATE: PASS` with the same tree fingerprint.           |
| Unblock                 | `humanOnly()`                                                                           |
| Post review comments    | Only a board click writes `post-requested.md`; `SKILL.md` forbids posting without it.   |
| Merge a PR or MR        | Never done by Alphonse. No code path merges or approves.                                |
