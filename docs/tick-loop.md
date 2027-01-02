# The tick loop

The tick loop is the unattended driver that moves jobs forward. It wakes every 15 seconds, or at once after progress, asks the job engine which stages can run, starts one fresh agent per runnable stage, runs the gate itself, then advances each job on the evidence the agent left behind. This page explains what one tick does, how a single agent pass is started and stopped, how the loop protects itself, and every `bin/tick` command.

## What a tick is

A tick is one round of the loop: read the queue, run what can run, advance what finished, then sleep unless a job moved on. You start the loop once per project, and it keeps ticking until you stop it or the agent session that started it ends (`src/tick/run/loop.ts` `cmdLoop`).

```bash
nohup bin/tick loop claude > .planning/alphonse/loop.log 2>&1 &
```

The orchestrator agent starts this command for you when you ask for work with `/alphonse`. The loop prefixes each of its own log lines with the time. It prints `started <job> <stage>` before each agent pass and each gate, then a status line when the tick ends. An unchanged status, such as an idle loop, prints only once. The status line lists each job it ran, the stage, the agent’s exit code, and the move `job advance` made, or why the job was held.

## Before the first tick

The loop checks its own footing once, before it ticks.

1. **Choose the harness.** The harness comes from `harness` in `.planning/alphonse/config.json`. If you name one on the command line and it differs, the loop refuses to start. It never picks a CLI by searching `PATH` (`src/tick/install/harness.ts`).
2. **Bring the policy up to date.** If any generated policy file is missing or differs from what `tick print` would write, the loop reinstalls it, because those files follow the skill’s code (`policyGaps`, then `cmdInstall`).
3. **Check the policy and skills.** `cmdCheck` refuses to start if the policy still doesn’t cover every deny and ask rule, or if a skill a stage needs is missing.
4. **Claim the loop slot.** The loop takes a non-blocking `flock` on `.planning/alphonse/tick-loop.lock` and writes its PID and start time to `tick-loop.pid`. A second loop in the same project exits with “another tick loop is already running for this project”.
5. **Register its owner.** The loop records the agent session that started it in `owners.json`, then watches it. When every owner has ended for 5 seconds, the loop stops itself (`src/job/owners.ts` `exitWhenOrphaned`).

## What one tick does

Each tick runs these steps in order (`src/tick/run/drive.ts` `driveRows`).

1. **Warn about stray agents.** `job procs` lists agent CLI processes. Any that Alphonse didn’t start and that aren’t yours are marked `UNMANAGED`, and the loop prints an alert the first time it sees each one.
2. **Read the queue.** `job queue` returns one line per job with an action. Before it answers, it parks any job whose state disagrees with the audit log.
3. **Skip when idle or stuck.** With nothing to run, the tick ends with `idle: nothing to run`, or with the stalled jobs and their reasons. A job stalls when two passes leave its `job.json` unchanged, or after one pass when a first-round build ticked every task but reported no status. The reason goes to `stalled.json` in the job folder and to the audit log, and the job shows under **Needs you** with a **Try again** button. The hold survives a loop restart. **Try again**, or any change to the job such as `job status`, releases it. Other jobs keep running.
4. **Check the agent CLI.** The first tick after the CLI’s version changes runs a probe pass, described in [The CLI probe](#the-cli-probe).
5. **Run each runnable job.** A job at `gate` gets `job gate <id>`, which the engine runs itself with no agent. Every other runnable stage gets one fresh agent pass, described in [One agent pass](#one-agent-pass). The loop notes where every branch points before the pass and compares afterwards (`src/job/repo/branch-watch.ts`). A branch that ends at a job's own commit is fine, since that is how the board lands a job. Any other branch that moved, appeared or went, and a checkout that switched branch, is reported. Where the sandbox keeps the pass away from every branch, something else made the change, usually you or your editor: the loop prints it, records it in `audit.log` and carries on, because each job has its own worktree. Where an agent could have done it (the sandbox is off, a Docker sandbox, or the `commit-push` stage), the loop holds the job with the reason and stops. Alphonse never switches your checkout itself.
6. **Advance each job.** After each pass, `job advance <id> auto` tries every legal next stage and keeps the first one the evidence allows. If none is allowed, the job stays where it is and the tick records `held (<reason>)`. The loop also keeps the engine’s refusal in `refused.json` in the job folder, and the next pass at that stage reads it in its brief as `LAST PASS WAS HELD`. It is one line of at most 300 characters, taken from the start, and never holds the agent’s own closing message. If the pass timed out or exited with an error, the line says so first. Each refusal replaces the last, and any change to `job.json` drops it. **Try again** doesn’t change `job.json`, so the next pass still gets it. A refusal that only you can settle, such as a spec you have not approved, is not kept.
7. **Tidy up.** `job cleanup` stops any agent group whose loop died, releases the worktrees of finished jobs, drops branches that have landed, and runs `git worktree prune`. Then `job repeats --open` opens a fix job for any harness failure that has repeated.
8. **Sleep, or carry on.** If a job advanced without an error to a stage that can run now, the next tick starts at once. That includes a failed gate that sends the job to `repair`, which the round limit bounds. In every other case the loop waits the tick interval, 15 seconds unless you pass another number. So an idle, held, stalled or failing job, or one that waits on you, can’t make the loop spin.

### Queue actions

`job queue` gives each job exactly one action, checked in this order (`src/job/commands/queue.ts`).

| Action   | When                                                         | What the tick does                              |
| -------- | ------------------------------------------------------------ | ----------------------------------------------- |
| `openpr` | You clicked **Open PR/MR** and the board couldn’t finish it. | Skips it. Your orchestrator session handles it. |
| `post`   | You clicked **Post comments**.                               | Skips it. Your orchestrator session posts once. |
| `done`   | The job is `ready`, `failed` or `rejected`.                  | Nothing.                                        |
| `hold`   | The job waits on you: approval, commit, unblock or stalled.  | Nothing until you act on the board.             |
| `run`    | The job can move, and fewer than `concurrency` jobs run.     | Runs its stage or its gate.                     |
| `wait`   | The job could move, but `concurrency` jobs already run.      | Nothing this tick.                              |

`concurrency` in `config.json` (default 3) caps how many jobs count as running. Agent passes still run one at a time per project, so `concurrency` limits how many jobs are in flight, not how many agents run at once.

## One agent pass

Each stage pass starts the harness CLI once, with a prompt built for that job and stage (`src/tick/run/agent.ts` `runAgent`).

1. **Build the prompt.** The shared prefix comes first and the job’s own details last, so the provider’s prompt cache can reuse the prefix. [How a stage pass works](architecture.md#how-a-stage-pass-works) lists the parts.
2. **Refuse after a failed login.** If `.planning/alphonse/run/auth-<harness>.block` exists, the pass stops with a message telling you to sign in and delete that file.
3. **Take the agent slot.** The pass takes an exclusive `flock` on `run/agent.lock`. The board chat takes the same lock, so only one agent runs per project at a time. The lock is released when its holder exits, so it can’t go stale.
4. **Start the CLI detached.** The CLI runs in its own process group, in the project folder, with its output written straight to `.planning/alphonse/runs/<start>-<pid>.jsonl`. The agent keeps logging even if the loop dies.
5. **Record the pass.** `run/<tick pid>.json` records the loop’s PID, the agent’s process group and both start times. `job cleanup` reads it to stop an agent whose loop died, and the pass deletes it on any exit.
6. **Wait for the agent to finish.** The pass waits for the CLI to exit, up to `pass_timeout`.
7. **Log the result.** The exit code goes to the audit log as a `tick` line, and the agent’s final message is printed to the loop log.

### Pass commands per harness

Each harness runs with its own non-interactive flags (`src/tick/run/argv.ts`).

| Harness    | Command                                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------------------------- |
| `claude`   | `claude -p --output-format stream-json --verbose --agent alphonse-<stage> <prompt>`                        |
| `opencode` | `opencode run --standalone --format json --agent alphonse-<stage> <prompt>`                                |
| `kiro`     | `kiro-cli chat --v3 --output-format stream-json --trust-tools=read_file --agent alphonse-<stage> <prompt>` |

The pass runs as the stage's generated agent, so it gets that agent's [model](models.md#tick-loop-passes), skill text and write scope. The prompt then holds only the job's part, because the agent already has the stage's rules.

Kiro needs `--trust-tools=read_file` because, since `kiro-cli` 3.12.1, a non-interactive run refuses reads outside the workspace, and the skills live in `~/.kiro`.

To run a different command, set `stage_command` in `config.json` to an array of strings. Alphonse replaces `{prompt}` in each string with the prompt. Such a pass runs as whatever agent your command names, so its prompt carries the stage rules. Run `bin/tick <harness> --dry-run` to print the command a pass would run, with `<brief>` in place of the prompt.

### Timeouts and stopping a pass

A pass that runs longer than `pass_timeout` seconds (default 7,200, so two hours) is stopped. The pass sends `SIGTERM` to the agent’s whole process group, waits up to 5 seconds, then sends `SIGKILL`. Stopping the group also stops any process the agent started. The pass is recorded with exit code 124, the same code the `timeout` command uses.

Ctrl+C and `kill` take the same path: the loop stops the running agent’s group, then exits. The orphan watcher uses `SIGTERM` too, so an ended owner session stops the agent the same way.

## The CLI probe

Agent CLIs change their permission rules between versions, and a rule change can leave every stage unable to read its skill or write its file. The probe catches that once per CLI version, before any stage runs (`src/tick/run/probe.ts`).

The probe runs the CLI’s `--version`. If that version matches the one recorded in `.planning/alphonse/probe.json`, the probe passes at once. Otherwise it runs one small agent pass that reads the `description:` line of the installed `SKILL.md` and writes it to a scratch file.

| Result                                      | What the loop does                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| The file holds the right line               | Records the version in `probe.json` and carries on.                                         |
| The CLI exited with an error before writing | Stops: “exited with code N before the permission check finished”.                           |
| No file was written                         | Stops: stages can’t write files. Fix `src/tick/core/policy.ts`, then `tick install`.        |
| The file holds the wrong text               | Stops: stages can’t read skills. Fix `src/tick/files/policy-files.ts`, then `tick install`. |

## How the loop protects itself

The loop runs unattended for hours, so it guards against the failures that would otherwise waste agent time.

| Risk                                        | Protection                                                                      |
| ------------------------------------------- | ------------------------------------------------------------------------------- |
| Two loops driving the same project          | `tick-loop.lock`, taken without waiting. The second loop exits.                 |
| Two agents editing the project at once      | `run/agent.lock`, shared with the board chat.                                   |
| A loop left running after you close the CLI | The owner watcher stops the loop 5 seconds after every owner session has ended. |
| An agent that never finishes                | `pass_timeout`, then the whole process group is stopped.                        |
| An agent orphaned by a crashed loop         | `run/<pid>.json` lets `job cleanup` find and stop its group.                    |
| Ticks that spin without progress            | The loop sleeps unless a job advanced. A job unchanged after 2 passes is held.  |
| A pass that changes your own branches       | The sandbox refuses the write. Where it cannot, the loop stops if one changed.  |
| A CLI update that breaks permissions        | The probe stops the loop with the file to fix.                                  |
| A signed-out CLI                            | `auth-<harness>.block` stops further passes until you sign in and delete it.    |
| Out-of-date policy files                    | The loop reinstalls them before its first tick.                                 |
| Edited job state                            | `job queue` parks any job whose `job.json` disagrees with the audit log.        |

The board chat writes `auth-<harness>.block` when the CLI’s output shows a refused login. The tick loop honours the file but doesn’t create it, so a signed-out CLI during a stage pass shows up as a failed pass instead.

## Commands

`bin/tick` drives policy setup and stage passes. Every command exits with code 2 when it refuses, with the reason after `refused:` (`bin/tick.ts`).

| Command                                  | What it does                                                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `tick loop [harness] [seconds] [--once]` | Starts the loop. `seconds` sets the wait after a tick without progress (default 15). `--once` runs one tick, then exits. |
| `tick <harness>`                         | Runs one tick in the foreground without the loop slot or the owner watcher. Ctrl+C exits with the interrupted code.      |
| `tick <harness> --dry-run`               | Prints the command a stage pass would run, without running it.                                                           |
| `tick stop`                              | Stops the running loop. It checks the PID’s start time and command first, so it never stops an unrelated process.        |
| `tick setup [harness]`                   | First-time setup, described in [Setup and policy commands](#setup-and-policy-commands).                                  |
| `tick install [harness]`                 | Writes every generated policy file that differs.                                                                         |
| `tick check [harness]`                   | Fails if the installed policy misses a rule or a skill is missing.                                                       |
| `tick print [harness]`                   | Prints every file `install` would write, with its path.                                                                  |
| `tick doctor [harness]`                  | Checks the CLI and the policy, then prints a fix for each failure.                                                       |
| `tick alias`                             | Links `alphonse-stop` into `~/.local/bin` and adds that folder to `PATH` in `~/.zshenv`.                                 |
| `tick list`                              | Prints the built-in list of blocked commands.                                                                            |

`harness` is optional wherever it appears. When you give it, it must match `config.json`.

### Setup and policy commands

`bin/job board` runs `tick setup` each time it starts the board (`src/tick/install/setup.ts`).

1. It sets the executable bit on any script in `bin/` that starts with `#!`, because agents may not be allowed to run `chmod`.
2. If `config.json` doesn’t exist, it writes one. The harness comes from the argument, or from the agent CLI that started the command. It adds default `checks` for common stacks (`src/tick/install/detect-checks.ts`).
3. It runs `tick install`, which writes only files that differ. A file of the same name that Alphonse didn’t write is first backed up as `<file>.alphonse-backup`. Generated files, `.planning/` and `.worktrees/` are added to `.git/info/exclude`, so `git status` stays clean.
4. It warns about any skill a stage needs that isn’t installed, links the skills, and runs `tick alias`.

`tick alias` does nothing on Windows, when `ALPHONSE_NO_SHELL_ALIAS=1`, or when `config.json` sets `"shell_alias": false`.

`tick doctor` reports `ok` or `FAIL` for each check below, and exits with an error if any check fails (`src/tick/install/doctor.ts`).

| Check            | Harness | Passes when                                                                |
| ---------------- | ------- | -------------------------------------------------------------------------- |
| CLI on `PATH`    | all     | The CLI is installed. The detail shows its version.                        |
| Policy files     | all     | Every generated file matches `tick print`.                                 |
| `kiro --v3` flag | kiro    | `kiro-cli chat --help` still offers `--v3`.                                |
| Kiro login       | kiro    | `kiro-cli whoami` succeeds.                                                |
| Kiro memory      | kiro    | `memory.mode` matches `kiro_memory` in `config.json` (default `disabled`). |

## Settings that change the loop

All of these live in `.planning/alphonse/config.json`.

| Setting                | Default       | Effect on the loop                                                         |
| ---------------------- | ------------- | -------------------------------------------------------------------------- |
| `harness`              | set by setup  | The only CLI the loop runs.                                                |
| `concurrency`          | 3             | How many jobs `job queue` marks `run` at once.                             |
| `pass_timeout`         | 7,200 seconds | How long one agent pass may run. Must be a positive whole number.          |
| `max_rounds`           | 6             | How many failed rounds park a job as `needs-human`.                        |
| `compact_at`           | 50%           | Context use that triggers compaction, passed to every CLI.                 |
| `stage_compact_window` | by model tier | The window `compact_at` is a percentage of. Claude only.                   |
| `stage_command`        | none          | A custom command for every stage pass, with `{prompt}` replaced.           |
| `kiro_memory`          | `disabled`    | The Kiro memory mode that `tick install` applies and `tick doctor` checks. |
| `shell_alias`          | `true`        | `false` stops `tick alias` from editing `~/.zshenv`.                       |

## Files the loop reads and writes

| Path under `.planning/alphonse/` | Purpose                                                               |
| -------------------------------- | --------------------------------------------------------------------- |
| `tick-loop.lock`                 | One loop per project.                                                 |
| `tick-loop.pid`                  | The loop’s PID and start time, read by `tick stop`.                   |
| `owners.json`                    | The agent sessions that own the loop and the board.                   |
| `run/agent.lock`                 | One agent at a time per project.                                      |
| `run/<pid>.json`                 | The running pass’s process group, read by `job cleanup`.              |
| `run/auth-<harness>.block`       | Present after a refused login. Delete it once you’ve signed in.       |
| `runs/<start>-<pid>.jsonl`       | Each pass’s event stream. The newest 200 are kept.                    |
| `probe.json`                     | The last CLI version per harness that passed the probe.               |
| `audit.log`                      | One `tick` line per pass start, compaction note, probe and exit code. |
| `loop.log`                       | The loop’s own output, when started with `nohup` as shown above.      |

## Troubleshooting the loop

| Symptom                                 | Cause                                                    | Fix                                                                                                              |
| --------------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| A job sits in a stage and never moves   | No loop is running for this project                      | Start the loop. A second start exits on its own, so starting it is always safe.                                  |
| `another tick loop is already running`  | A loop holds `tick-loop.lock`                            | Expected. Find it with `bin/job procs`, or stop it with `bin/tick stop`.                                         |
| `stalled, click Try again on the board` | A job made no progress. The line gives the reason        | Fix the reason, then click **Try again** under **Needs you**.                                                    |
| `git changed outside this job`          | A branch no job owns changed during a pass               | Check the branches it names with `git reflog <branch>`. If it was you, click **Try again** and restart the loop. |
| `held (…)` in the loop log              | The agent finished, but its evidence didn’t allow a move | Read the reason. The next tick runs the stage again.                                                             |
| `<harness> refused its login earlier`   | The CLI is signed out                                    | Sign in, then delete `.planning/alphonse/run/auth-<harness>.block`.                                              |
| `a stage agent could not write a file`  | The CLI’s permission rules changed                       | Update the rules in `src/tick/core/policy.ts`, run `tick install`, restart.                                      |
| `config.json says harness 'x', not 'y'` | You named a different harness on the command line        | Drop the argument, or change `harness` in `config.json`.                                                         |
| `alert: unmanaged agent process(es)`    | An agent CLI is running that Alphonse didn’t start       | Check it with `bin/job procs`. Stop it with `bin/job stop-proc <pid>` if needed.                                 |
| A pass ended with exit 124              | It hit `pass_timeout`                                    | Split the work, or raise `pass_timeout` in `config.json`.                                                        |
