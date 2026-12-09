# harness-proposer

Find out why past stage runs failed or wasted turns, then propose one small change to how Alphonse drives its agents. Read-only until the last step. Do not touch `policy/*`, any guard, or `.planning/alphonse/runs/`.

Every run is a folder in `.planning/alphonse/runs/<time>-<job>-<stage>/` with `prompt.txt`, `meta.json`, `harness/` (the policy and config in force), `output.log` (raw agent output) and `result.json` (exit code, passed).

1. List the runs with `ls`. Read `result.json` for a spread of passed and failed ones, across all three CLIs (claude, opencode, kiro).
2. Search the whole `runs/` folder with `rg` for the repeated error, the wasted turn, the retry loop, then read a failing `output.log` with `rg -N '' <file>`. Use `rg` alone: no `grep`, `cat`, `find` or other search tools, so the work stays fast across the repo. Do not rely on `result.json` alone: it says that a run failed, not why.
3. Compare the `harness/` copy of a failed run with a passing run of the same stage. Name the difference that could explain it, and say how sure you are.
4. If two earlier changes regressed together, separate them before blaming either. Prefer an additive change (new input, new check) over rewriting existing flow.
5. Write `proposal.md` in the job folder: the evidence (run folders and the lines you found), the one change, which CLIs it affects (claude, opencode and kiro together, or an explicit note on why a CLI cannot take it), and how to measure it.
6. Do not edit the harness yourself. A person applies the change. Guard changes always need a person.
