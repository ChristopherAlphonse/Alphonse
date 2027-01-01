# Operations runbook

This runbook covers what you need to run Alphonse day to day: requirements, install, what setup writes on your machine, the first run, the commands you will use, stop, undo and uninstall, fixes for common problems, and how to upgrade or roll back.

## Requirements and platform support

| Requirement | Details                                                                                                                                                                                                                                                                                             |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bun         | Version 1.4.5 or later.                                                                                                                                                                                                                                                                             |
| Platform    | macOS, Linux or WSL (Windows Subsystem for Linux) for the engine, board and loop. On native Windows the browser tool, the VS Code launcher and the board run. The tick loop's process control is ported but not yet proven end to end, and `alphonse-stop` is not ported (see [risk R2](risks.md)). |
| Agent CLI   | One of `claude` (Claude Code), `opencode` or `kiro-cli` (Kiro), signed in. Alphonse has no API key of its own.                                                                                                                                                                                      |
| git         | Your project must be a git repository with at least one commit.                                                                                                                                                                                                                                     |
| Optional    | `gh` (GitHub) or `glab` (GitLab), authenticated, for PRs and MRs; Chrome for the browser skill; VS Code ≥ 1.80 for the launcher.                                                                                                                                                                    |

The agent CLI must be signed in. Alphonse never signs in, and it never stores provider credentials.

## Install

```bash
git clone https://github.com/ChristopherAlphonse/Alphonse.git ~/.alphonse

# Pick one skills folder
# dest=~/.claude/skills          # Claude Code
dest=~/.config/opencode/skills   # OpenCode
# dest=~/.kiro/skills            # Kiro

mkdir -p "$dest"
ln -s ~/.alphonse "$dest/alphonse"
ln -s ~/.alphonse/browser "$dest/browser"
```

In each project, keep Alphonse's state out of git:

```bash
printf '.planning/\n.worktrees/\n' >> .gitignore
```

`tick setup` also adds `.planning/`, `.worktrees/` and every generated file to `.git/info/exclude`, so `git status` stays clean even without the `.gitignore` lines.

## What setup writes on your machine

On the first `bin/job board` (which runs `tick setup`) and on any later `tick setup`, Alphonse may write these files.

**In your home folder:**

| Path                                                                                                         | When                          | Purpose                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `~/.claude/skills/alphonse`, `~/.config/opencode/skills/alphonse`, `~/.kiro/skills/alphonse` (and `browser`) | When the skills folder exists | Links to the Alphonse checkout (the `browser` link points at `browser/`). An existing link to another Alphonse checkout is moved; any other entry is left alone. |
| `~/.local/bin/alphonse-stop`                                                                                 | `tick alias`                  | Symlink that makes the stop command callable from anywhere. An existing file or link of that name is replaced.                                                   |
| `~/.zshenv`                                                                                                  | `tick alias`, zsh only        | Appends one `export PATH="$HOME/.local/bin:…:$PATH"` line ending with `# added by alphonse tick setup`, if not already present. Other shells are not touched.    |
| `~/.cache/browse/` (`BROWSE_STATE`)                                                                          | Browser bridge                | `bridge.token`, `browser.key`, `bridge.pid`, mode `0600`.                                                                                                        |

Opt out of the shell changes with `"shell_alias": false` in `config.json` or `ALPHONSE_NO_SHELL_ALIAS=1`.

**In your project:**

| Path                                                           | Purpose                                                                                                                                      |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `.planning/alphonse/config.json`                               | Project settings: harness, checks and more. Created if missing, with detected checks for common stacks.                                      |
| `.planning/alphonse/` other state                              | Jobs, audit log, seals, keys hashes, runs, locks, board session database, pipeline, standing rules. See [Data and state](data-and-state.md). |
| `.planning/alphonse-board/`                                    | Board state: `watch.json`, `watch.lock` and `chat.jsonl`.                                                                                    |
| `.worktrees/<job>/`                                            | One git worktree per build or review job.                                                                                                    |
| `.claude/settings.local.json` and other generated Claude files | Policy, guard and status hooks, stage agents; the original settings are backed up once as `.claude/settings.local.json.alphonse-backup`.     |
| `opencode.jsonc` and `.opencode/`                              | Generated OpenCode policy, guard files and plugin.                                                                                           |
| `.kiro/agents/`, `.kiro/hooks/`                                | Generated Kiro agents and guard hooks. A Kiro pass also writes `.kiro/settings/cli.json` while auto-compact is on.                           |
| `.git/info/exclude`                                            | Lines for every generated file, `.planning/` and `.worktrees/`.                                                                              |

Every generated file, its source and how to restore or remove it are listed in [Configuration reference](config-reference.md#policy-files).

## First run checklist

1. In the project folder, open your agent CLI and ask: `/alphonse <request>` (Claude Code, Kiro) or `@alphonse <request>` (OpenCode).
2. The orchestrator runs `bin/job board`. Setup runs once, the board starts, and the reply begins with `http://127.0.0.1:PORT/?c=CODE` and a `stop it:` command. Open the link in a browser.
3. Click **Docs** in the board to read the guide inside the board, or start with [Using the board](board-ui.md).
4. Set the gate checks in `.planning/alphonse/config.json`, for example `"checks": {"test": "bun test", "lint": "bun run lint"}`. Setup detects a default for common stacks (`src/tick/install/detect-checks.ts`).
5. The orchestrator creates the job and starts `nohup bin/tick loop <harness> > .planning/alphonse/loop.log 2>&1 &`.
6. On the board: read and approve the spec; review `pr-body.md` and click **Commit locally**; optionally click **Open PR/MR**.
7. When you are done, run `alphonse-stop` from the project folder (or the `stop it:` command from the reply).

The board exits by itself after 1,800 seconds with no requests (`ALPHONSE_BOARD_IDLE`) or 5 seconds after its owning agent session ends. The loop exits 5 seconds after its owning session ends. You do not have to leave anything running.

## What leaves your machine

- Alphonse itself makes no outbound calls and has no telemetry.
- The agent CLI you choose sends prompts and the files it reads to its model provider, under that provider's terms. This includes stage passes, the board chat, comment posting and the VS Code launcher.
- `git push`, the PR/MR button (`gh`/`glab`), and **Post comments** contact your git remote or forge, only when you or an agent trigger them.
- The browser tool sends traffic only to pages in the Agent tab group, under your rules.
- The board listens on `127.0.0.1` only. See [Security architecture](security.md) and [Data and state](data-and-state.md).

## Commands you will need

Run these from your project folder. They call Alphonse at the path from [Install](#install), and act on the project you run them in.

```bash
~/.alphonse/bin/tick print              # show what setup would write
~/.alphonse/bin/tick check              # check installed policy against what's expected
~/.alphonse/bin/tick doctor claude      # diagnose a harness: claude, opencode or kiro
~/.alphonse/bin/tick claude             # run one pass instead of the loop
~/.alphonse/bin/job queue               # list runnable work
~/.alphonse/bin/job procs               # see agent processes
~/.alphonse/bin/job repeats             # see repeated harness failures
~/.alphonse/bin/job openpr <id>         # retry a failed Open PR
~/.alphonse/bin/job cleanup             # clean up worktrees and stale agents
~/.alphonse/bin/alphonse-stop           # stop the board and loop (the exact command is printed at start)
```

For stage timings, type `times` in the board chat. The full list of commands is in [Command reference](cli-reference.md).

## Stop, undo and uninstall

### Stop

| Goal                                  | Command                                              | What happens                                                                                                                       |
| ------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Stop this project's board and loop    | `alphonse-stop` (or `~/.alphonse/bin/alphonse-stop`) | Stops the board and the loop for the current git project. Safe to run when nothing is running.                                     |
| Stop every project's board and loop   | `alphonse-stop --all`                                | Uses `pgrep`/`pkill` to stop every Alphonse board and loop on the machine. Not available on native Windows.                        |
| Stop the loop only (pause new stages) | `bin/tick stop`                                      | Checks the recorded PID, start time and command, then stops the loop. A running agent pass is stopped with it. The board stays up. |
| Stop the board only                   | `bin/board.ts stop`                                  | Checks the recorded PID and port, then stops the board. The loop keeps running.                                                    |
| Stop a running agent pass             | Ctrl+C or `kill` on the loop                         | Stops the agent's whole process group. The pass is recorded with exit code 124.                                                    |
| Clean up an orphan agent              | `bin/job cleanup`                                    | Stops agent groups whose loop died and runs `prune`.                                                                               |

### Undo

- **A job:** `bin/job retire <id>` moves a non-terminal job to `rejected`, releases its worktree and deletes its gate logs. Its branch stays.
- **Finished jobs and worktrees:** `bin/job prune` releases finished worktrees, drops merged branches, archives landed jobs under `.planning/alphonse/archive/<id>/` and prunes git worktrees. The board's **Archive N finished** does the archive part.
- **A review comment or PR:** reverse it on GitHub or GitLab. Alphonse keeps no copy.
- **Claude settings:** `.claude/settings.local.json.alphonse-backup` holds the original. To withdraw Alphonse's rules, copy the backup back, or remove the rules and hooks listed in `.claude/hooks/alphonse-managed.json`.
- **Generated files in the project:** run `bin/tick print` to see them, then delete them and their `.git/info/exclude` lines. See [Configuration reference](config-reference.md#restore-or-remove).
- **A version upgrade:** see [Upgrading and rollback](#upgrading-and-rollback).
- **The board's pipeline change:** propose the reverse change and apply it.

### Uninstall

There is no uninstall script. To remove Alphonse completely:

1. Stop everything: run `alphonse-stop` in each project, then `alphonse-stop --all` if needed. Stop the browser bridge if it runs (close the terminal that started it, or delete `~/.cache/browse/bridge.pid` after the process ends).
2. Remove the skill links you created: `alphonse` and `browser` in `~/.claude/skills`, `~/.config/opencode/skills` or `~/.kiro/skills`.
3. Remove the checkout: `rm -rf ~/.alphonse`.
4. Remove the stop alias: `rm -f ~/.local/bin/alphonse-stop`. Remove the line ending in `# added by alphonse tick setup` from `~/.zshenv` if it is there.
5. Remove browser state: `rm -rf ~/.cache/browse` (or `$BROWSE_STATE`). Remove the Chrome extension from `chrome://extensions` and the VS Code extension from your editor if you installed them.
6. If you set `kiro_memory`, reset Kiro's memory mode: `kiro-cli settings memory.mode disabled`.
7. In each project, remove the files Alphonse generated: `.claude/settings.local.json` (restore it from `.alphonse-backup` first if you want your original settings), `.claude/hooks/alphonse-*`, `.claude/hooks/guard-lib`, `.claude/agents/alphonse-*`; `opencode.jsonc`, `.opencode/guard`, `.opencode/plugins/alphonse-guard.js`; `.kiro/agents/alphonse*`, `.kiro/hooks/alphonse-*`, `.kiro/hooks/guard-lib`, `.kiro/settings/cli.json`. Remove the lines Alphonse added to `.git/info/exclude`.
8. Remove project state: `.planning/`, `.planning/alphonse-board/` and `.worktrees/`. Run `git worktree prune` and delete any `feature/<id>` branches you do not want.
9. Check `git status` and `git worktree list`.

Files that stay unless you delete them: your own git branches and commits, and the agent CLI's own transcripts (for example `~/.claude/projects/`).

## Troubleshooting

| Symptom                                                                                                                                       | Likely cause                                                                                                                              | Fix                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `bun: command not found`, or the guard says `alphonse guard: bun is not on PATH, blocking this call`                                          | Bun is not installed or not on `PATH`                                                                                                     | Install Bun 1.4.5 or later and open a new terminal.                                                                           |
| `refused: could not tell which harness this is. Run tick setup claude\|opencode\|kiro.`                                                       | The CLI could not be detected from the parent process                                                                                     | Run the command shown, or add `"harness"` to `.planning/alphonse/config.json`.                                                |
| `refused: config.json says harness 'x', not 'y'`                                                                                              | You named a different harness on the command line                                                                                         | Drop the argument, or change `harness` in `config.json`.                                                                      |
| `.planning/alphonse/config.json is not valid JSON` or `must hold a JSON object`                                                               | A broken edit to `config.json`                                                                                                            | Fix the JSON and rerun the command.                                                                                           |
| `refused: .claude/settings.local.json is not valid JSON, so the alphonse policy cannot be merged into it. Fix the file, then run tick setup.` | Your Claude settings file is broken                                                                                                       | Fix the JSON, then run `bin/tick setup`.                                                                                      |
| `refused: no free port from 8766 to 8776`                                                                                                     | All board ports are busy                                                                                                                  | Free a port, or run the board on a specific port with `bin/board.ts watch <port>`.                                            |
| `auto_watch is off, or the board could not start. Run job watch yourself`                                                                     | `auto_watch: false`, or the board failed to start                                                                                         | Run `bin/job watch` from the project folder and read its error.                                                               |
| `board replaced: its code changed since it started. The old link (…) no longer works.`                                                        | Alphonse code changed while the board was running                                                                                         | Use the new link printed by `bin/job board`.                                                                                  |
| `Board link says forbidden` after a restart                                                                                                   | The board restarted and issued a new session                                                                                              | Use the new link printed by `bin/job board`.                                                                                  |
| `alphonse-stop is not ported to Windows yet`                                                                                                  | `alphonse-stop` uses `pgrep` and `pkill`, which native Windows lacks                                                                      | Stop this project's board with `bun bin/board stop` from the project folder, or use macOS, Linux or WSL.                      |
| Git errors at job creation (`not a git repository`, `does not have any commits yet`)                                                          | The folder is not a git repo, or has no commit                                                                                            | Run `git init` and make at least one commit.                                                                                  |
| Permission denied writing `.planning/`, `.claude/` or `~/.zshenv`                                                                             | The folder is not writable by your user                                                                                                   | Fix the folder ownership or permissions, or set `"shell_alias": false` to skip `~/.zshenv`.                                   |
| Job shows `needs-human` with “audit log says …”                                                                                               | `job.json` and `audit.log` disagree (an edit or a crash)                                                                                  | Read the note. If legitimate, use **Restore audit history** on the board; otherwise investigate who edited state.             |
| “audit.log was replaced or truncated since it was sealed”                                                                                     | The log file was replaced or cut short                                                                                                    | **Restore audit history** after confirming what happened.                                                                     |
| Job sits in a stage and never moves                                                                                                           | No tick loop running for this project                                                                                                     | Start the loop ([First run checklist](#first-run-checklist), step 5). A second loop exits on its own.                         |
| “another tick loop is already running”                                                                                                        | A loop holds `tick-loop.lock`                                                                                                             | Expected. Find it with `bin/job procs`, or stop it with `bin/tick stop`.                                                      |
| `<harness> refused its login earlier`                                                                                                         | The CLI is signed out                                                                                                                     | Sign in, then `rm .planning/alphonse/run/auth-<harness>.block`.                                                               |
| Gate fails with “tests-kept”                                                                                                                  | The build changed or removed an existing test                                                                                             | Add new tests instead; or name the path in `spec.md` and approve again.                                                       |
| Gate fails with “checks-kept”                                                                                                                 | The build added a suppression comment, an empty error handler or a “not implemented” stub, or changed a lint, format or type-check config | Fix the cause instead; or name the path in `spec.md` and approve again.                                                       |
| Gate fails with “protected paths touched”                                                                                                     | The change edits CI, hooks, `.env`, `CODEOWNERS` and so on                                                                                | Make that change by hand outside Alphonse, or add a reviewed exception to `protected_paths`.                                  |
| Gate fails with `set checks in …/config.json`                                                                                                 | `checks` is missing or empty                                                                                                              | Add at least one check command to `config.json`.                                                                              |
| Command blocked “is not on the allow list”                                                                                                    | The project uses a tool the policy does not list                                                                                          | Add it to `allow` in `config.json` (or to `policy/<harness>`) and run `bin/tick install <harness>`. Never weaken a deny rule. |
| Board chat says `<engine> was not found on PATH`                                                                                              | The chosen CLI is not installed for the board's environment                                                                               | Install it or pick another engine in the chat bar.                                                                            |
| Board chat says `another agent is running for this project (one at a time)`                                                                   | A stage pass holds `agent.lock`                                                                                                           | Wait for it to finish.                                                                                                        |
| Board chat says `<engine> needs you to sign in again`                                                                                         | The CLI reported a login failure                                                                                                          | Sign in, then delete the file named in the message.                                                                           |
| **Sync** says `Update available`                                                                                                              | Policy files or board code are older than the skill on disk                                                                               | Click **Update now**, or run `bin/tick setup` and restart with `bin/job board`.                                               |
| Browser: “not paired”                                                                                                                         | No key, or the key was revoked                                                                                                            | `bun browser/scripts/browse.ts pair`, then enter the code in the extension's options.                                         |
| Browser: bridge port error                                                                                                                    | Port 9223 is in use                                                                                                                       | Set `BROWSE_BRIDGE_PORT` to another port and restart the bridge.                                                              |
| Open PR/MR failed: `refused: <id> could not open the PR/MR, see openpr-requested.md`                                                          | `gh`/`glab` missing, not logged in, or a protected path was touched                                                                       | Read the reason in `openpr-requested.md`, fix it, then run `bin/job openpr <id>`.                                             |

## Forwarding the audit log

To keep a copy of `audit.log` that agents on this machine cannot change, set `audit_forward` in `.planning/alphonse/config.json` to a command that reads lines on stdin and writes them to your store:

```json
{ "audit_forward": ["logger", "-t", "alphonse"] }
```

- While the board or `tick loop` runs, new lines are sent every 15 seconds, one JSON object per line. Lines written while neither runs are sent at the next start.
- A send counts only when the command exits 0 within 10 seconds. A failed send is printed and repeated, so your store can receive a line twice.
- If lines that were already sent have changed, a `violation` is recorded and the whole log is sent again. Your store then holds both versions.
- The command runs outside the sandbox with your permissions. Agents cannot edit `config.json` or the forwarder's record, `audit-forward.json`.
- Your store must refuse edits and deletes for the copy to count as evidence. Alphonse does not check that.

## Upgrading and rollback

- **Upgrade:** `git -C ~/.alphonse pull`. The next loop pass reinstalls policy files whose stamps changed. A running board detects its own code changing (`stale()`) and shows a stale notice; click **Sync → Update now**, or restart with `bin/job board`.
- **Rollback:** `git -C ~/.alphonse checkout v<previous>`, then `bin/tick setup`. State files keep the same format across versions in this range.
- **Restoring Claude settings:** `.claude/settings.local.json.alphonse-backup` holds the original.

## Related pages

- [Using the board](board-ui.md)
- [Alphonse Bot](bot.md)
- [Command reference](cli-reference.md)
- [Configuration reference](config-reference.md)
- [Data and state](data-and-state.md)
- [Security architecture](security.md)
- [The tick loop](tick-loop.md)
