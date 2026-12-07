# TypeScript port: manual UAT

Run this by hand on a scratch project, not on a repo you care about. Each step says what to run and what you should see. Mark a step failed if the result differs, and note the output.

Automated checks already pass (`bun test src`, `npm run lint`, `npm run lint:types`, `npm run typecheck`). This document covers what they do not: the real agent CLIs, the browser, and the install paths.

## 0. Setup

```sh
SKILL=<path-to-calphonse-skills/alphonse>   # set this to your local clone
cd "$SKILL" && npm ci --ignore-scripts && bun --version      # Bun 1.4.5 or newer
export P=$(mktemp -d) && cd "$P" && git init -q -b main && git config user.email t@e.invalid && git config user.name T
echo 'export {};' > a.ts && git add -A && git commit -qm init
git branch feature/UAT-1
alias job="$SKILL/bin/job"; alias board="$SKILL/bin/board"; alias tick="$SKILL/bin/tick"
export ALPHONSE_ROOT=$P
```

Expected: no errors. Every `bin/*` file runs with Bun and nothing needs Python.

## 1. tick: install the policy files

| Step | Run                                            | Expect                                                                                                                                                                         |
| ---- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1.1  | `tick list`                                    | A list of blocked commands (`git merge`, `git cherry-pick`, ...)                                                                                                               |
| 1.2  | `tick setup claude`                            | Exit 0. `.claude/settings.local.json`, `.claude/hooks/alphonse-guard.ts` and `alphonse-status.ts` exist                                                                        |
| 1.3  | `tick check claude`                            | Exit 0, nothing out of date                                                                                                                                                    |
| 1.4  | `tick print kiro`                              | Prints kiro agent JSON, no error                                                                                                                                               |
| 1.5  | `tick setup kiro`                              | `.kiro/agents/alphonse.json` exists                                                                                                                                            |
| 1.6  | `tick print opencode`                          | **Known failure**: `policy/opencode.policy.jsonc` has trailing commas (line 306). Record whether it still fails                                                                |
| 1.7  | `grep '"command"' .claude/settings.local.json` | Every hook command starts with `bun` or a `command -v bun` check. (`python3 -m pytest*` still appears in the allow list: that lets the agent run a project's own Python tests) |

## 2. guard: the hook blocks what it should

```sh
echo '{"tool_name":"Bash","tool_input":{"command":"git push -f"},"cwd":"'$P'"}' | $SKILL/bin/guard.ts "$P/.claude/hooks/alphonse-guard.json"; echo "exit $?"
echo '{"tool_name":"Bash","tool_input":{"command":"ls"},"cwd":"'$P'"}' | $SKILL/bin/guard.ts "$P/.claude/hooks/alphonse-guard.json"; echo "exit $?"
echo '{}' | $SKILL/bin/guard.ts /nonexistent; echo "exit $?"
```

Expect: `git push -f` exits 2 with a "blocked" message. `ls` exits 0. A missing rules file exits 2 (the guard fails closed).

## 3. job: the stage machine from the command line

| Step | Run                                                                    | Expect                                                                                             |
| ---- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 3.1  | `job create uat-1 "First task" --quick`                                | Exit 0                                                                                             |
| 3.2  | `job queue`                                                            | One `wait` row for `uat-1` at `spec`                                                               |
| 3.3  | `job approve uat-1`                                                    | Refused: `approve is a human action: use the board`. Same for `commit`, `unblock`, `review-branch` |
| 3.4  | `job advance uat-1 build`                                              | Refused: no approval                                                                               |
| 3.5  | `job pipeline show`                                                    | Three workflows listed with stage order, plus `nodes you can add`                                  |
| 3.6  | `job pipeline propose add build amend build` then `job pipeline apply` | Propose works. Apply is refused (human action). `job pipeline clear` works                         |
| 3.7  | `job times`                                                            | A table, no error                                                                                  |
| 3.8  | `job note uat-1 "hello"`, `job brief uat-1 spec "be careful"`          | Exit 0, shown in `job queue`                                                                       |
| 3.9  | `job bogus` and `job advance only-one`                                 | Both refused with a usage message                                                                  |

## 4. board: the browser (the part never tried by hand)

```sh
board ensure        # prints 127.0.0.1:PORT/?c=CODE
```

Open `http://` plus that value in a browser.

| Step | Do                                                                                                      | Expect                                                                                                              |
| ---- | ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 4.1  | Open the link                                                                                           | The dashboard loads (named after the folder), three tabs: Feature, Audit, Acceptance. No console errors             |
| 4.2  | Reload the page without `?c=`                                                                           | Still works (the session cookie), no login loop                                                                     |
| 4.3  | Open `http://127.0.0.1:PORT/api/boards` directly in a new private window                                | `403 {}`                                                                                                            |
| 4.4  | Select `uat-1` on the Feature tab                                                                       | Its stage, files and notes show. Click `spec.md` and the text loads                                                 |
| 4.5  | Write a `spec.md` with `STATUS: READY` in `.planning/alphonse/jobs/uat-1/`, then click **Approve spec** | The job moves to `build` and `.worktrees/uat-1` exists                                                              |
| 4.6  | Edit a file in the page editor and save                                                                 | Saved. Edit the same file on disk first and save again: the page reports a conflict, not an overwrite               |
| 4.7  | Leave the page open 1 minute                                                                            | The job list keeps updating, the tab does not reload by itself                                                      |
| 4.8  | In the chat bar (Act off) ask "add an amend stage after build", then click **Apply**                    | A pending change shows, then the stage order changes after Apply                                                    |
| 4.9  | Click **Update** (sync)                                                                                 | Runs `tick setup`, shows the result and the version                                                                 |
| 4.9b | Worktrees panel                                                                                         | Lists the main checkout and `uat-1`. A merged, clean worktree with no job shows **Remove**; the main one never does |
| 4.11 | `board stop`                                                                                            | Prints `stopped board PID`. The link no longer loads                                                                |
| 4.12 | `board ensure` twice                                                                                    | The second call prints the same link and starts nothing new                                                         |

## 5. The gate, commit and ship (still on `uat-1`)

```sh
cd $P/.worktrees/uat-1 && echo 'export const x = 1;' > new.ts && cd $P
printf 'STATUS: READY\nNO-TESTS: docs only\n\nbuilt\n' > .planning/alphonse/jobs/uat-1/build.md
job advance uat-1 gate && job gate uat-1          # expect: GATE: PASS
job advance uat-1 ship
printf 'body\n' > .planning/alphonse/jobs/uat-1/pr-body.md
printf 'feat: uat\n' > .planning/alphonse/jobs/uat-1/commit.md
```

Click **Commit locally** on the board. Expect: a commit `feat: uat` on `feature/UAT-1` (`git -C .worktrees/uat-1 log -1`), then `job advance uat-1 ready` works.

Failing gate: set `"checks": "exit 1"` in `.planning/alphonse/config.json`, make a new job, repeat. Expect `GATE: FAIL`, `advance ship` refused, `advance build` allowed, details in `round-N/checks.md`.

## 6. Real agent chat (never tried with a real CLI)

Do this for each CLI you have installed and signed in to. `claude` first.

| Step | Do                                                                                  | Expect                                                                                           |
| ---- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 6.1  | In the chat bar choose the engine, ask "what stage is uat-1 in?"                    | A plain answer about the job, no error                                                           |
| 6.2  | Ask it to "add a note to uat-1 saying hi"                                           | `job queue` shows the note (the agent ran `job note`)                                            |
| 6.3  | Ask a general question ("what is the capital of France?") in Act mode               | It declines and says it only handles the board                                                   |
| 6.4  | Ask it to approve the spec                                                          | It tells you to click the button. It does not approve                                            |
| 6.5  | Send two turns and check `.planning/alphonse-board/chat.jsonl`                      | Both turns logged                                                                                |
| 6.6  | Sign out of the CLI, then ask something                                             | An error telling you to sign in again; a `run/auth-<engine>.block` file appears. Remove it after |
| 6.7  | Switch engine to `opencode`, then `kiro` (if enabled in `engines` in `config.json`) | Each answers, or says clearly it is not enabled or not on PATH                                   |

## 7. tick loop with a real agent

```sh
tick claude --dry-run        # prints what it would run, runs nothing
tick claude                  # one pass on the oldest waiting job
tick loop claude 15 --once   # one loop iteration
```

Expect: `--dry-run` starts no agent. A real pass starts one agent, writes the stage file, and exits. A second pass started while the first runs is refused (one agent at a time). `tick stop` and `alphonse-stop` end the loop and the board.

## 8. Leftovers and cleanup

| Step | Run                                                       | Expect                                                         |
| ---- | --------------------------------------------------------- | -------------------------------------------------------------- |
| 8.1  | `job procs`                                               | Lists nothing orphaned                                         |
| 8.2  | `job cleanup`                                             | Exit 0                                                         |
| 8.3  | `job close uat-1`, `job prune`                            | The job is archived, its worktree removed                      |
| 8.4  | `alphonse-stop --all`                                     | Stops any board or loop, prints `stopped every board and loop` |
| 8.5  | `cd $SKILL && git ls-files \| grep -E '\.py$\|pyproject'` | No output (no Python left)                                     |
| 8.6  | `cd $SKILL && npm run check`                              | Format, lint, types and tests all pass                         |

## Not covered by anyone yet

- Windows (the board, tick and guard are not ported there).
- `ALPHONSE_DEV=1` (the dev supervisor was dropped).
- A job older than the port: a project with job files made by the Python version. Open one on the board and run `job queue` on it. This matters most before you flip anyone over.

## Result

Record pass or fail per step. Anything marked **Known failure** (1.6) is not new.
