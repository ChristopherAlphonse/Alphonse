# Commands and settings

Run `bin/job` and `bin/tick` from the target project root. State lives in `.planning/alphonse/` and worktrees in `.worktrees/`.

## `config.json`

`.planning/alphonse/config.json`. `bin/tick setup` writes it when it is missing. Agents cannot write it; only you can.

| Key | Default | What it does |
| --- | --- | --- |
| `harness` | none | `claude`, `opencode` or `kiro`. Required. Never read from PATH. |
| `checks` | none | One command, or a map of name to command such as `{"test": "npm test", "lint": "npm run lint"}`. The gate runs each one. Names are lowercase letters, digits, `-` or `_`, up to 24 characters, and cannot be `gate`, `tree`, `reason`, `status`, `protected`, `tests-touched` or `coverage`. |
| `checks_timeout` | `1800` | Seconds one check may run. |
| `coverage` | off | `{"command": "...", "min": 80}`. The gate fails when the last percentage the command prints is under `min`. |
| `test_paths`, `source_paths` | `[]` | Path patterns saying what counts as a test and what counts as source for the tests-touched check. |
| `protected_paths` | none | Extra patterns agents may not write, added to the built-in list (CI files, `.env`, hooks, `.planning/alphonse/**` and others). |
| `concurrency` | `1` | How many repo agents run at once. |
| `max_rounds` | `3` | Build rounds per job. The next failure parks the job as `needs-human`. |
| `pass_timeout` | `7200` | Seconds one agent pass may run before it is killed. |
| `allow` | none | Extra shell command patterns the policy lets agents run. A deny or ask rule still wins. |
| `unmanaged` | off | Set to `"stop"` to let `bin/job stop-proc` stop an agent process Alphonse did not start. |
| `shell_alias` | on | Set to `false` to stop `setup` linking `alphonse-stop` into `~/.local/bin`. |

The gate also fails when the diff changes source but no test, unless `build.md` has `NO-TESTS: <reason>` under its STATUS line.

## `bin/job`

Agents run these through the skill. The actions that need a human (`approve`, `commit`, `unblock`, `review-branch`) are refused here; use the board.

| Command | What it does |
| --- | --- |
| `create <id> "<title>" [--repo DIR] [--quick \| --full \| --review BASE HEAD \| --investigate \| --prove]` | Make a job. Plain is a build job from spec. `--quick` skips shape, build-review, polish and custom stages. `--full` keeps shape. `--review` reviews BASE..HEAD. `--investigate` answers a question with no diff. `--prove` checks finished work and writes a UAT document. `--repo` targets one repo of several. |
| `board` | Start the board if none runs and print its link. |
| `queue` | One row per job: `run`, `hold`, `wait` or `done`, with a hint. |
| `advance <id> <stage>` | Move a job once its stage file has the evidence. |
| `gate <id>` | Run the checks and write `round-N/checks.md` with `GATE: PASS` or `FAIL`. |
| `route`, `stack <id>` | Set the routed review lenses; refresh the suggested stack skills. |
| `progress <id> <done> <total>` | Report task progress during build. |
| `note <id> <text>` | Record what the agent is doing right now. |
| `brief <id> <stage> <text>` | Set, or clear with empty text, your note for one stage. |
| `edit <id> <file> <old> <new>` | Replace one exact piece of text in a job's `.md` file. Never touches `job.json` or STATUS lines. |
| `wait [seconds]` | Block (90 by default) until a job waiting on you no longer does. |
| `close <id>` | Finish a job at ship whose work was committed outside the board. |
| `retire <id>` | Stop a job you no longer want. It moves to rejected and the branch stays. |
| `prune` | Remove clean worktrees and merged branches that finished jobs left. |
| `cleanup` | Stop agent process groups whose tick is gone, then prune. |
| `procs` | List agent processes on this machine and who owns them. Read-only. |
| `stop-proc <pid>` | Stop one unmanaged agent process. Needs `"unmanaged": "stop"`. |
| `times` | Time spent per stage. |
| `pipeline`, `standing`, `act` | Show or set the stage pipeline, your standing rules, and Act mode for the chat bar. |
| `watch`, `serve` | Run the board in the foreground. |

## `bin/tick`

| Command | What it does |
| --- | --- |
| `tick setup [harness]` | Write `config.json` if missing, install the harness policy if missing or out of date, link `alphonse-stop`. Safe to repeat. |
| `tick <harness> [--dry-run]` | Run one agent pass. |
| `tick loop [harness] [seconds] [--once]` | Keep running passes, every 15 seconds by default. |
| `tick stop` | Stop this project's loop. |
| `tick install\|check\|print [harness]` | Write the policy files; report what is missing or different; print what would be written. |
| `tick alias` | Link `alphonse-stop` and put `~/.local/bin` on PATH for zsh. |
| `tick list` | List the blocked commands. |

## Environment variables

| Variable | Effect |
| --- | --- |
| `ALPHONSE_ROOT` | Project root instead of the current directory. |
| `ALPHONSE_NO_SHELL_ALIAS=1` | Same as `"shell_alias": false`. |
| `ALPHONSE_BASE` | Set by the gate for each check: the job's base commit. |
