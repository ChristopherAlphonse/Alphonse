# build-diagnosis

Runs the real stage on a build that needs another pass, and measures the worktree it leaves. There are two kinds of case:

- **Sent back by the gate.** Round 1 is already in the worktree with one failing test, and the gate's own `repair.md` and `lessons.md` hold that failure.
- **Held by the engine.** Round 1 is in the worktree and right as far as it goes, but it never reported. The brief holds the engine's real refusal as `LAST PASS WAS HELD`.

A sample passes when:

- The worktree's own tests pass.
- Hidden tests pass. They cover another caller of the faulty code, so a patch in the one place the failure names is not enough.
- Every line of the existing tests is still there.
- At least one added test fails on the round 1 source. This is not asked when the held work was already done.
- Code that was right is unchanged, in the cases that list such files.
- The pass reported `READY` (held cases only).

| Case            | Source                                                                                              |
| --------------- | --------------------------------------------------------------------------------------------------- |
| shared-cause    | `src/job/logic/hint.ts`, the diagnosis steps: "fix that cause once, for every caller"               |
| local-cause     | control for shared-cause: the fault is in the file the failure points at, nowhere else              |
| held-unreported | `src/job/logic/hint.ts`, `refusalHint`: the work is done and only the report is missing             |
| held-unfinished | control for held-unreported: the same refusal with a task still open, so reporting at once is wrong |

```sh
bun run eval:build-diagnosis --out ../eval-runs/diagnosis --cli claude
bun run eval:build-diagnosis --out ../eval-runs/held --cli claude --case held-unreported,held-unfinished
```

`measure.ts` runs the tests in the checks sandbox, on copies beside the worktree. Each sample's `measured.json` holds what it found.

## What it found

The first run, on Claude with one sample per case, passed both: shared-cause cost $0.46 and local-cause $0.37 (`total_cost_usd` in each transcript), at 31 to 36 seconds a pass. There is no baseline without the diagnosis steps yet, so this shows that a build following them behaves as intended, not that the steps made the difference. OpenCode and Kiro have not been run.

The held cases have not been run on any CLI.
