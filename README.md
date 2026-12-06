# Alphonse

Alphonse is a set of agent skills and a local board for getting software work done with AI coding agents, without handing them the keys. Agents do the work. A script checks the evidence before anything moves forward, and you approve the steps that matter.

## Modes

Alphonse works in modes. Each mode is a skill you start from your agent.

| Mode     | Command                    | What it does                                                                 |
| -------- | -------------------------- | ---------------------------------------------------------------------------- |
| Alphonse | `/alphonse <feature idea>` | Takes a feature from idea to a reviewed, committed change on a local branch. |

Alphonse chains this repo's other skills as stages. A script moves each job from stage to stage and checks evidence before every move. You follow the work, approve, and chat on a board of connected stages.

Alphonse also runs three other kinds of job:

- **Review.** Scopes an existing branch or diff, runs independent reviewers, verifies the findings, and writes a report with paste-ready comments. A review never writes code and never posts unless you say so.
- **Investigate.** Answers a question that has no diff, such as "how good is X?".
- **Prove.** Checks that a finished task works for real and writes a UAT (user acceptance test) document.

## What agents can and cannot do

Agents can edit code in a job's worktree, commit, and push with plain `git commit` and `git push`. Force pushes are blocked. No agent approves a spec, unblocks a parked job, or merges a PR or MR. Those stay with you. Agents may open one.

`SKILL.md` is the contract an agent follows.

## How a job moves

A job sits in one stage at a time. Stages marked **you** wait for a board click. Everything else needs evidence in a file.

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

1. Link Alphonse and the skills it calls into `~/.claude/skills`: `alphonse`, `lets-talk-about-it`, `prd-mode`, `swe`, `simplify`, `review-blind-spots`, `reconcile-reviews`, `code-review-frontend`, `qa-review`, `test-review`, `comment-reaper`, `prove-it-works`, `pr-body-style`, plus your stack skills.
2. Install the harness policy: `bin/tick setup` (the Alphonse skill runs it for you on first use). It detects your harness, writes `.planning/alphonse/config.json` when it is missing (adding `checks` when it can see the repo's test command), and merges into `.claude/settings.local.json`, which is not committed.
3. Optional: edit `.planning/alphonse/config.json` to set the commands that must pass before review. The gate runs each check, and also fails when source changes with no test change.

   ```json
   {
     "harness": "claude",
     "checks": { "test": "npm test", "lint": "npm run lint", "types": "npm run typecheck" }
   }
   ```

4. Start a job in Claude Code: `/alphonse <feature idea>`.
5. Open the board: `bin/job board`, then the address it prints.
6. Click **Approve spec** when the spec is right. At ship, click **Commit locally** only if an agent hasn't already committed the branch.
7. Keep passes going after your clicks: `bin/tick loop claude` in a spare terminal, or `/loop 5m /alphonse run`.

Gitignore `.planning/` and `.worktrees/` in the project.

Review a branch: `bin/job create <id> "<title>" --review BASE HEAD`, then `/alphonse run`. Look into a question with no diff ("how good is X?"): `bin/job create <id> "<title>" --investigate`. Check something already built works: `bin/job create <id> "<what to check>" --prove`. In a new project `/alphonse` sets itself up on first run, and Alphonse Bot can start the job from the board's chat.

## Who can do what

| Action                                 | Agent                   | You, on the board               |
| -------------------------------------- | ----------------------- | ------------------------------- |
| Create, advance, gate, route, progress | yes, through `bin/job`  | no need                         |
| Edit code in the worktree              | yes, may commit         |                                 |
| Approve the spec                       | no                      | yes                             |
| Commit                                 | yes, plain `git commit` | yes, one click                  |
| Unblock a parked job                   | no                      | yes                             |
| Push                                   | yes, plain `git push`   | your own step                   |
| Open a PR or MR                        | yes (`gh pr create`, `glab mr create`) | merging stays yours |

## Where to read more

| You want                            | Read                                      |
| ----------------------------------- | ----------------------------------------- |
| The full contract an agent follows  | [SKILL.md](SKILL.md)                      |
| The safety claim and its evidence   | [Assurance case](ASSURANCE_CASE.md)       |
| Every command and setting           | [Commands and settings](docs/commands.md) |
| Claude Code, OpenCode and Kiro      | [Harnesses](docs/harnesses.md)            |
| How releases and versions work      | [Releases](docs/releases.md)              |
| What the board chat assistant knows | [board-agent.md](board-agent.md)          |
