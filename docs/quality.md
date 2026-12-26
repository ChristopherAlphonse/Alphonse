# Engineering and quality

Alphonse is checked by one command, `bun run check`, which runs formatting, lint, type checks and 958 tests. This page describes that pipeline, the security and behaviour suites, the code conventions, and the measured test run behind this guide.

## The check pipeline

`bun run check` runs, in order: the Bun version check, the dashboard bundle freshness check, `oxfmt --check`, `oxlint`, type-aware `oxlint`, the `tsrs` type check, and `bun test src bin browser vscode dashboard scripts/lint scripts/ci evals`. `bun run ci:local` runs the same checks on Linux in Docker.

## Tests

- 958 tests in 120 files, about 12,700 lines, beside the code they test (`*/test/`).
- Security-specific suites: `browser/scripts/test/security.test.ts` (static rules over shipped files), `browser/scripts/test/attack.e2e.test.ts` (attacks a running bridge and the real extension code), `src/board/server/test/security.test.ts`, the guard tests in `bin/guard-lib/test/`, and the integrity and oracle tests in `src/job/test/`.
- Behavioural contracts held by tests: the stage rules stay in the prompts (`src/tick/test/stage-rules.test.ts`); prompts share a cacheable prefix (`src/tick/test/run.test.ts`); a forged approval parks a job (`src/job/test/job.test.ts`); a weakened test fails the gate (`src/job/test/flow.test.ts`).
- One contract table covers every CLI's run stream (`src/job/test/runs-contract.test.ts`): each behaviour has a fixture per CLI, and a CLI that lacks one names why.

**Measured result for this snapshot:** 932 of 958 pass; all 26 failures are explained by the test container ([Verification run for this document](#verification-run-for-this-document)).

## Evals

Tests cannot show what a model does with Alphonse's prompt text. `evals/` runs a real CLI through `runAgent` against the real stage prompt and grades the file it writes, several samples per case, with a baseline to compare against. CI runs only the graders' unit tests; the evals themselves make paid calls. How to run one, and the rules for cases, are in `evals/README.md`.

## Conventions (`AGENTS.md`)

No comments unless they explain why; TSDoc on exports; named constants for every number; named compound conditions; the iteration construct matched to the operation; READMEs describe use only, with internals in `docs/`; Bun only; Conventional Commits enforced by `commitlint`.

## Verification run for this document

Recorded in this repository at the time of writing:

`bun test src bin browser vscode dashboard scripts/lint scripts/ci evals`, Bun 1.4.4 on Linux, in a cloud container running as root:

```text
932 pass
26 fail
Ran 958 tests across 120 files. [187s]
```

All 26 failures trace to the test environment, not the product:

| Failures                                                                        | Cause                                                                                                                                                                           | Proof                                                                                                                        |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 24 in `browser/scripts/test/attack.e2e.test.ts`, plus `elevated.test.ts`        | The container runs as root, and the bridge **refuses to start elevated** (`refuseElevated` in `browser/scripts/shared/util.ts`), so every attack test timed out waiting for it. | Re-run as an unprivileged user: `attack.e2e.test.ts` and `elevated.test.ts` all pass.                                        |
| 1 in `src/lib/test/compat.test.ts` (`killGroup` stops a group and its children) | The container’s PID 1 does not reap orphans, so killed children stay as zombies (state `Z`), and `pidAlive` uses `kill(pid, 0)`, which succeeds on a zombie.                    | A manual group kill in the same container left both children in state `Z`. On a normal host with a reaping init this passes. |

A minor finding follows from the last row: `pidAlive` treats a zombie as alive. That is harmless on normal hosts, but `job cleanup` could misreport stale agents inside containers without an init process ([risk R13](risks.md), fixed in PR #178).

Bun 1.4.4 was used here, one patch below the `engines` floor of 1.4.5; no failure traces to that.
