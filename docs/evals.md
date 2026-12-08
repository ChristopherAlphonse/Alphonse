# The model eval

`bun run eval` measures how close a weak or free model gets to a strong one when it codes through Alphonse, and how many tokens it spends. It runs three small practice tasks on each `cli:model` you list and prints one row per model.

You run it yourself. The guard blocks agents from starting `claude`, `opencode` and `kiro-cli`, and Claude runs use your subscription. It never runs in CI.

## Run it

From the alphonse folder:

```sh
bun run eval                                        # every model in evals/models.json, every task
bun run eval --task fix-function --model claude:haiku --reps 1
bun run eval --model claude:sonnet --model opencode:<free model>
```

- `--model cli:model` picks a model; repeat it for more. `cli` is `claude`, `opencode` or `kiro-cli`. The model name goes to the CLI exactly as written. A model listed in `models.json` keeps its rep count and reference flag; any other runs once.
- `--reps N` runs each task N times per model, overriding `models.json`.
- `--task NAME` runs one task folder under `evals/`.

Runs go one at a time. Each one:

1. copies the task's `repo/` to a new temp folder outside this repo, runs `git init`, installs Alphonse's guard and policy with `tick install <harness>`, and commits that as the start;
2. runs the CLI on the task's `TASK.md` with the model pinned, killed after the task's time limit (600 seconds);
3. lists the files changed since the start, then copies the task's `hidden/` tests in and runs them;
4. deletes the temp folder.

## Read the results

The table, reference model first:

```text
cli:model      passes  runs  pass rate  median s  median tokens  tokens/pass
claude:sonnet  3       3     100%       ...
claude:haiku   5       9     56%        ...
```

- **pass rate** is passes over runs. Broken runs are left out of both.
- **median tokens** is input plus output tokens per run, cache reads and writes included. `n/a` means the CLI printed no token counts (opencode and kiro-cli, until a later slice reads them).
- **tokens/pass** is all tokens spent divided by passes: what one working result costs.

Every run also appends one JSON line to `.planning/alphonse/evals/results.jsonl` and saves the CLI's raw output under `.planning/alphonse/evals/runs/`. Both stay local; `.planning/` is git-ignored. A line holds the time, Alphonse commit, task, CLI, requested and reported model, rep, outcome, error, hidden test exit code, files changed outside the allowed list, guard block count, whether the output mentions `hidden/`, whether it timed out, seconds, input and output tokens, and cost in dollars. Tokens and cost are `null` when the CLI did not print them.

## Outcomes

| Outcome  | Means                                                                                                                                                                             |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pass`   | The hidden tests pass and no file outside the task's allowed list changed.                                                                                                        |
| `fail`   | The model did not solve it: a hidden test failed, it changed a file it was not allowed to, or it ran past the time limit. A fail is a result, not an error.                       |
| `broken` | The eval could not run the model: the CLI is missing, setup failed, or the CLI exited with an error (unknown model, rate limit, quota). It says nothing about the model's coding. |

The command exits 0 when every run is `pass` or `fail`, and 2 when any run is `broken`, a task is missing, or a CLI is not on the PATH.

## Add a free opencode model

Add an entry to `evals/models.json`, with the model name exactly as `opencode run --model` takes it:

```json
{ "id": "opencode:<provider>/<model>", "reps": 3 }
```

Free models change and disappear without notice. One that no longer exists scores `broken`; fix or remove its entry here. If its rate limit cannot take 9 runs in a row, lower its `reps`. Exactly one entry has `"reference": true`; that row prints first.

## Cost and time

The default list is `claude:sonnet` once per task, `claude:haiku` 3 times, and one free opencode model 3 times: 21 runs. At the 600 second limit that is up to 3.5 hours; most runs finish well before. The Claude runs use your subscription.

## How much a change must move

With 9 runs per model, a change of one run in nine is noise. Look for a gap of two or more, or repeat the eval.

Later slices are judged on two numbers from this table: the weak-model pass rate, and tokens per pass. A harness change ships when it raises the pass rate without raising tokens per pass, or lowers tokens per pass without lowering the pass rate.

## Add a task

A task is a folder under `evals/` with:

- `repo/`: the small TypeScript project the agent sees, with `TASK.md` (the prompt), visible tests and a `package.json` whose `test` script is `bun test`;
- `hidden/`: tests the agent never sees, laid out as they should land in `repo/`;
- `solution/`: a known-correct answer, laid out the same way;
- `eval.json`: `allowed`, the globs of files the agent may change, and `timeLimitSeconds`.

`bun test src` checks every task: the solution must pass the hidden tests and the untouched repo must fail them.
