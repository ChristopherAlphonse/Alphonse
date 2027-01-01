# Evals

An eval runs a real agent CLI against Alphonse's real prompt text and scores what it writes. Use one where a unit test cannot help: model output changes from run to run, and a small wording change in a node hint, a stage rule or a skill can move it.

Write or run an eval when a change touches what an agent sees: `nodes/*.json` hints, `nodes/rules.md`, `skills/*`, `src/tick/run/prompt.ts`, or anything `hintParts` adds.

| Eval                                | Measures                                                                                                                         |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| [ship-title](ship-title/)           | Whether the ship stage writes a `pr-body.md` that Alphonse accepts, with a title in the history's form and no attribution lines. |
| [build-diagnosis](build-diagnosis/) | Whether a build the gate sent back fixes the cause of the failure, keeps the existing tests and adds one that proves the fix.    |
| [security-audit](security-audit/)   | Whether an audit stage finds a planted flaw, leaves safe look-alikes alone, and writes a file the engine accepts.                |
| [security-diff](security-diff/)     | Whether the security pass of a code review blocks a planted flaw in an ordinary file, and passes a safe look-alike.              |

## Run an eval

1. Set Alphonse up for the CLI once: `bun bin/tick setup <claude|opencode|kiro>`, and sign that CLI in.
2. Run `bun run eval:<eval> --out <dir> --cli <claude|opencode|kiro>`. Pick an output directory outside the repo.

Each pass runs inside the agent sandbox, as a real stage pass does, so `srt` must be installed (`bun bin/tick doctor <cli>` checks it). Evals make paid model calls, so CI does not run them. CI typechecks `evals/` and runs the graders' unit tests.

## The shape of an eval

- `evals/<eval>/run.ts` is the entry point, with a `package.json` script `eval:<eval>`. It calls `runEval` (`evals/lib/run-eval.ts`), which owns the flags, the temp projects, the pass and the summary.
- `evals/<eval>/README.md` says what the eval measures, how to run it and what a run costs.
- Cases are data in `cases.ts`. Each case has an `id`, names the rule or failure it comes from, and says what must hold.
- The eval builds its prompt from source (`stagePrompt`, `hintParts`, the node files) and runs it through `runAgent`, the same code path and sandbox as a real pass. Never copy prompt text into an eval.
- Flags: `--out <dir>` (required), `--cli`, `--case <ids>`, `--samples <n>` and `--baseline <earlier results.json>`. Unknown cases and a bad baseline are refused before any model call.
- A run writes `results.json`, a `summary.md` for a person, and each sample's graded output and run transcript. The first two are written again after each sample, so a run that is cut short still shows the samples it finished and what they spent.
- `test/grade.test.ts` tests the grader, which is plain logic. It runs in CI.

## Rules for cases

- A case reproduces a real failure, or guards a written rule. Name its source.
- Add the case before the fix, and see it fail on the old text. Then change Alphonse, not the case.
- Add controls: cases where ordinary output is right. They catch a fix that overcorrects.
- Run each case several times. A case fails when half or more of its samples fail. Compare against a baseline on the same CLI and model.
- No real names, hosts or ticket keys in cases. Use `ACME-<n>` and `example.invalid`.
- Every behaviour is measured on every CLI the eval supports. A CLI that cannot run a case says why in the eval's README.

## Cost

`summary.md` shows what each case and the whole run spent, and each row of `results.json` has it under `spent`. The figure is the one the CLI reports in its run transcript, not a bill:

| CLI         | Unit    | Read from                                                                          |
| ----------- | ------- | ---------------------------------------------------------------------------------- |
| Claude Code | Dollars | `total_cost_usd` in the last `result` event                                        |
| OpenCode    | Dollars | The sum of each `step_finish` `cost`. A subagent's steps are not in the transcript |
| Kiro        | Credits | The sum of the `credit` entries in each `metadata` event's `meteringUsage`         |

Credits are never converted to dollars. A pass that was stopped or crashed can end without reporting a cost. Its sample is listed as unpriced and the total leaves that pass out, so the real figure is higher. A pass stopped partway on OpenCode or Kiro counts what it reported until then.

Run only the cases your change touches until they pass, with `--samples 1`. Then run the full suite once per CLI before the PR merges.
