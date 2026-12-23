# build-diagnosis

Runs the real build stage on a job the gate sent back, and measures the worktree it leaves. Round 1 is already in the worktree with one failing test, and `lessons.md` holds that failure as the gate writes it.

A sample passes when:

- The worktree's own tests pass.
- Hidden tests pass. They cover another caller of the faulty code, so a patch in the one place the failure names is not enough.
- Every line of the existing tests is still there.
- At least one added test fails on the round 1 source.
- Code that was right is unchanged (control only).

| Case         | Source                                                                                 |
| ------------ | -------------------------------------------------------------------------------------- |
| shared-cause | `src/job/logic/hint.ts`, the diagnosis steps: "fix that cause once, for every caller"  |
| local-cause  | control for shared-cause: the fault is in the file the failure points at, nowhere else |

```sh
bun run eval:build-diagnosis --out ../eval-runs/diagnosis --cli claude
```

`measure.ts` runs the tests in the checks sandbox, on copies beside the worktree. Each sample's `measured.json` holds what it found.

## What it found

The first run, on Claude with one sample per case, passed both: shared-cause cost $0.46 and local-cause $0.37 (`total_cost_usd` in each transcript), at 31 to 36 seconds a pass. There is no baseline without the diagnosis steps yet, so this shows that a build following them behaves as intended, not that the steps made the difference. OpenCode and Kiro have not been run.
