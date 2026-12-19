# Operations runbook

This runbook covers what you need to run Alphonse day to day: requirements, install, the first run, the commands you’ll use, fixes for common problems, and how to upgrade or roll back.

## Requirements

- Bun ≥ 1.4.5 on macOS or Linux. Windows is supported only for the browser tool and the VS Code launcher (see [risk R2](risks.md)).
- One agent CLI: `claude`, `opencode` or `kiro-cli`, signed in.
- git. For PRs and MRs: `gh` (GitHub) or `glab` (GitLab), authenticated.
- Optional: Chrome for the browser skill; VS Code ≥ 1.80 for the launcher.

## Install

```bash
git clone https://github.com/ChristopherAlphonse/Alphonse.git ~/.alphonse
dest=~/.claude/skills            # or ~/.config/opencode/skills, or ~/.kiro/skills
mkdir -p "$dest"
ln -s ~/.alphonse "$dest/alphonse"
ln -s ~/.alphonse/browser "$dest/browser"
```

In each project, add `.planning/` and `.worktrees/` to `.gitignore`.

## First run and daily use

1. In the project, ask the CLI: `/alphonse <request>` (OpenCode: `@alphonse <request>`).
2. The orchestrator runs `bin/job board`, which runs `tick setup` and starts the board. The reply begins with `http://127.0.0.1:PORT/?c=CODE` and a `stop it:` command.
3. Set the gate checks in `.planning/alphonse/config.json`, for example `"checks": {"test": "bun test", "lint": "bun run lint"}`. Setup detects a default for common stacks (`src/tick/install/detect-checks.ts`).
4. The orchestrator creates the job and starts `nohup bin/tick loop <harness> > .planning/alphonse/loop.log 2>&1 &`.
5. On the board: read and approve the spec; then review `pr-body.md` and click **Commit locally**; optionally click **Open PR/MR**.

## Commands you will need

| Task                                    | Command                                                     |
| --------------------------------------- | ----------------------------------------------------------- |
| Show what setup would write             | `bin/tick print`                                            |
| Check installed policy against expected | `bin/tick check`                                            |
| Diagnose a harness                      | `bin/tick doctor [claude\|opencode\|kiro]`                  |
| One pass instead of a loop              | `bin/tick <harness>`                                        |
| List runnable work                      | `bin/job queue`                                             |
| See agent processes                     | `bin/job procs`                                             |
| See repeated harness failures           | `bin/job repeats`                                           |
| Retry a failed Open PR                  | `bin/job openpr <id>`                                       |
| Clean up worktrees and stale agents     | `bin/job cleanup`                                           |
| Stop the board                          | `bin/alphonse-stop` (the exact command is printed at start) |
| Stage timings                           | board chat: `times`                                         |

## Troubleshooting

| Symptom                                                   | Likely cause                                               | Fix                                                                                                               |
| --------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Job shows `needs-human` with “audit log says …”           | `job.json` and `audit.log` disagree (an edit or a crash)   | Read the note. If legitimate, use **Restore audit history** on the board; otherwise investigate who edited state. |
| “audit.log was replaced or truncated since it was sealed” | The log file was replaced or cut short                     | **Restore audit history** after confirming what happened.                                                         |
| Job sits in a stage and never moves                       | No tick loop running for this project                      | Start the loop ([First run and daily use](#first-run-and-daily-use), step 4). A second loop exits on its own.     |
| “another tick loop is already running”                    | A loop holds `tick-loop.lock`                              | Expected. Find it with `bin/job procs`.                                                                           |
| `<harness> refused its login earlier`                     | The CLI is signed out                                      | Sign in, then `rm .planning/alphonse/run/auth-<harness>.block`.                                                   |
| Gate fails with “tests-kept”                              | The build changed or removed an existing test              | Add new tests instead; or name the path in `spec.md` and approve again.                                           |
| Gate fails with “protected paths touched”                 | The change edits CI, hooks, `.env`, `CODEOWNERS` and so on | Make that change by hand outside Alphonse, or add a reviewed exception to the floor list in code.                 |
| Board link says forbidden                                 | The board restarted (new session); the old link is dead    | Use the new link printed by `bin/job board`.                                                                      |
| Command blocked “is not on the allow list”                | The project uses a tool the policy does not list           | Add it to `policy/<harness>` and run `bin/tick install <harness>`. Never weaken a deny rule.                      |
| Browser: “not paired”                                     | No key, or the key was revoked                             | `bun browser/scripts/browse.ts pair`, then enter the code in the extension’s options.                             |

## Upgrading and rollback

- **Upgrade:** `git -C ~/.alphonse pull`. The next loop pass reinstalls policy files whose stamps changed. A running board detects its own code changing (`stale()`) and shows a stale notice; restart it with `bin/job board`.
- **Rollback:** `git -C ~/.alphonse checkout v<previous>`, then `bin/tick setup`. State files keep the same format across versions in this range.
- **Restoring Claude settings:** `.claude/settings.local.json.alphonse-backup` holds the original.
