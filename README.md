# Alphonse

Agent skills and a local board for getting software work done with AI coding agents. Agents do the work, a script checks the evidence before each move, and you approve the steps that matter.

## Modes

| Mode     | Command                    | What it does                                                                 |
| -------- | -------------------------- | ---------------------------------------------------------------------------- |
| Alphonse | `/alphonse <feature idea>` | Takes a feature from idea to a reviewed, committed change on a local branch. |

Alphonse chains its own stages, each with a built-in skill from `skills/`. You follow the work on a board, approve the steps that matter and chat with the agents.

Alphonse also runs three other kinds of job.

- Review: scopes an existing branch or diff, runs independent reviewers, verifies the findings and writes a report with paste-ready comments. A review never writes code and never posts unless you say so.
- Investigate: answers a question that has no diff, such as “how good is X?”.
- Prove: checks that a finished task works and writes a user acceptance test (UAT) document.

## How a job moves

A job sits in one stage at a time. Each move needs evidence in a file, except the moves that mention you, which wait for a click on the board.

```mermaid
stateDiagram-v2
    [*] --> shape
    shape --> spec: shape.md says READY
    shape --> rejected: rejection.md
    spec --> build: you approve the spec
    build --> gate: build.md says READY
    gate --> build_review: GATE PASS
    gate --> build: GATE FAIL
    build_review --> polish: VERDICT PASS
    build_review --> build: CHANGES (a verified blocker)
    polish --> gate: polish.md says DONE
    polish --> build: REWORK
    gate --> ship: GATE PASS after polish
    ship --> ready: a commit exists (your click or an agent)
    ready --> [*]
    rejected --> [*]
    build --> needs_human: BLOCKED, or rounds used up
    needs_human --> build: you click Unblock
```

## Quick start

Setting up takes seven steps, and step 3 is optional. In a new project, the first run of `/alphonse` does step 2 for you.

1. Link Alphonse into `~/.claude/skills`. It needs no other skill: the compact skill texts it uses live in `skills/` and go straight into each stage agent's prompt.
2. Install the harness policy with `bin/tick setup`. A harness is the agent program you use: Claude Code, OpenCode or Kiro. The command detects your harness, writes `.planning/alphonse/config.json` if missing (with `checks` when it finds a test command), and merges into `.claude/settings.local.json`, which you don't commit.
3. Optional: edit `.planning/alphonse/config.json` to set the commands that must pass before review. The gate runs each check, and also fails when source changes with no test change.

   ```json
   {
     "harness": "claude",
     "checks": { "test": "bun test", "lint": "bun run lint", "types": "bun run typecheck" }
   }
   ```

4. Start a job in Claude Code: `/alphonse <feature idea>`.
5. Open the board: `bin/job board`, then the address it prints.
6. Click **Approve spec** when the spec is right. At ship, click **Commit locally** only if an agent hasn't already committed the branch.
7. Keep jobs moving after your clicks: run `bin/tick loop claude` in a spare terminal, or `/loop 5m /alphonse run`.

Add `.planning/` and `.worktrees/` to the project's `.gitignore`.

Other jobs start from the command line:

- Review a branch: `bin/job create <id> "<title>" --review BASE HEAD`, then `/alphonse run`.
- Investigate a question with no diff: `bin/job create <id> "<title>" --investigate`.
- Prove something already built works: `bin/job create <id> "<what to check>" --prove`.

Alphonse Bot can also start a job from the board's chat.

## Editor and browser

This repo ships two add-ons: a VS Code extension that starts Alphonse, and a browser skill that lets agents use your own Chrome.

- VS Code extension (`vscode/`): the **Open Alphonse** command opens a terminal and starts the first installed command line interface (CLI) of claude, opencode or kiro with the prompt `Use the alphonse skill`. Run it with `cmd+alt+a` or the button in the editor title bar. The `alphonse.clis` setting sets which CLIs to try and in what order. To try the extension, open `vscode/` in VS Code and press F5.
- Browser skill (`browser/`): one tool for Claude Code, Kiro and OpenCode that drives your own signed-in Chrome through an extension. Set it up once with `bun browser/scripts/browse.ts launch`. Details are in [browser/README.md](browser/README.md).

## Who can do what

Agents do most of the work through `bin/job`. The board holds the steps that need your decision.

| Action                                 | Agent                                  | You, on the board   |
| -------------------------------------- | -------------------------------------- | ------------------- |
| Create, advance, gate, route, progress | yes, through `bin/job`                 | no need             |
| Edit code in the worktree              | yes, may commit                        |                     |
| Approve the spec                       | no                                     | yes                 |
| Commit                                 | yes, plain `git commit`                | yes, one click      |
| Unblock a parked job                   | no                                     | yes                 |
| Push                                   | yes, plain `git push`                  | your own step       |
| Open a pull or merge request           | yes (`gh pr create`, `glab mr create`) | merging stays yours |

## Where to read more

Each row maps what you want to the document that covers it.

| You want                            | Read                                       |
| ----------------------------------- | ------------------------------------------ |
| The orchestrator's contract         | [SKILL.md](SKILL.md)                       |
| The rules each stage agent follows  | [nodes/rules.md](nodes/rules.md), `nodes/` |
| The safety claim and its evidence   | [Assurance case](ASSURANCE_CASE.md)        |
| Every command and setting           | [Commands and settings](docs/commands.md)  |
| Claude Code, OpenCode and Kiro      | [Harnesses](docs/harnesses.md)             |
| The browser skill and its extension | [browser/README.md](browser/README.md)     |
| How releases and versions work      | [Releases](docs/releases.md)               |
| What the board chat assistant knows | [board-agent.md](board-agent.md)           |
