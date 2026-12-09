# Alphonse

Agent skills and a local board for getting software work done with AI coding agents. Agents do the work, and you approve the steps that matter.

## What it does

| Command                                         | What you get                                                            |
| ----------------------------------------------- | ----------------------------------------------------------------------- |
| `/alphonse <feature idea>`                      | A feature taken from idea to a reviewed, committed local branch.        |
| `bin/job create <id> "<title>" --review B H`    | A review of a branch with verified findings and paste-ready comments.   |
| `bin/job create <id> "<title>" --investigate`   | An answer to a question that has no diff, such as "how good is X?".     |
| `bin/job create <id> "<what to check>" --prove` | A check that finished work works, with a user acceptance test document. |

A review never writes code and never posts unless you say so. Alphonse Bot can also start a job from the board's chat.

## Quick start

1. Link Alphonse into `~/.claude/skills`.
2. Run `bin/tick setup`. It detects your agent CLI (Claude Code, OpenCode or Kiro) and writes `.planning/alphonse/config.json`. In a new project, the first `/alphonse` does this for you.
3. Optional: set the commands that must pass before review in `.planning/alphonse/config.json`.

   ```json
   {
     "harness": "claude",
     "checks": { "test": "bun test", "lint": "bun run lint", "types": "bun run typecheck" }
   }
   ```

4. Start a job: `/alphonse <feature idea>`.
5. Open the board: `bin/job board`, then the address it prints.
6. Click **Approve spec** when the spec is right. At ship, click **Commit locally** if the branch isn't committed yet.
7. Keep jobs moving: run `bin/tick loop claude` in a spare terminal, or `/loop 5m /alphonse run`.

Add `.planning/` and `.worktrees/` to your project's `.gitignore`.

## What you decide

Agents create, advance, edit, commit, push and open pull requests. These stay with you:

- Approving the spec, on the board.
- Unblocking a parked job, on the board.
- Merging.

## Add-ons

- VS Code extension (`vscode/`): **Open Alphonse** (`⌘⌥A`, or `Ctrl+Alt+A` on Windows and Linux) starts your agent CLI with the Alphonse skill. See [vscode/README.md](vscode/README.md).
- Browser skill (`browser/`): lets agents use your own signed-in Chrome. See [browser/README.md](browser/README.md).

## More

- [Commands and settings](docs/commands.md)
- [Claude Code, OpenCode and Kiro](docs/harnesses.md)
