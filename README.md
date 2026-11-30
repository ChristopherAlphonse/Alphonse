# Alphonse

Alphonse is a set of agent skills and a local board for getting software work done with AI coding agents, without handing them the keys. Agents do the work. A script checks the evidence before anything moves forward, and you approve the steps that matter.

## Modes

Alphonse works in modes. Each mode is a skill you start from your agent.

| Mode | Command | What it does |
| --- | --- | --- |
| Factory | `/factory <feature idea>` | Takes a feature from idea to a reviewed, committed change on a local branch. |

Factory chains this repo's other skills as stages. A script moves each job from stage to stage and checks evidence before every move. You follow the work, approve, and chat on a board of connected stages.

Factory also runs three other kinds of job:

- **Review.** Scopes an existing branch or diff, runs independent reviewers, verifies the findings, and writes a report with paste-ready comments. A review never writes code and never posts unless you say so.
- **Investigate.** Answers a question that has no diff, such as "how good is X?".
- **Prove.** Checks that a finished task works for real and writes a UAT (user acceptance test) document.

## What agents can and cannot do

Agents can edit code in a job's worktree, commit, and push with plain `git commit` and `git push`. Force pushes are blocked. No agent approves a spec, unblocks a parked job, or opens a PR or MR. Those stay with you.

Every feature, command, safety layer and setting is in [docs/](docs/README.md). `SKILL.md` is the contract an agent follows.

## How a job moves

A job sits in one stage at a time. Stages marked **you** wait for a board click. Everything else needs evidence in a file.

```mermaid
stateDiagram-v2
    [*] --> shape
    shape --> spec: shape.md says READY
    shape --> rejected: rejection.md
    spec --> build: you approve the spec
    build --> gate: build.md says READY
    gate --> polish: GATE PASS
    gate --> build: GATE FAIL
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

1. Link factory and the skills it calls into `~/.claude/skills`: `factory`, `lets-talk-about-it`, `prd-mode`, `swe`, `code-review-frontend`, `qa-review`, `test-review`, `comment-reaper`, `prove-it-works`, `pr-body-style`, plus your stack skills.
2. In the project, create `.planning/factory/config.json` with your harness and the command that must pass before review:

   ```json
   { "harness": "claude", "checks": "npm test" }
   ```

3. Install the harness policy: `bin/tick setup` (it also writes the config above when it is missing, and merges into `.claude/settings.local.json`, which is not committed). The factory skill runs it for you on first use.
4. Start a job in Claude Code: `/factory <feature idea>`.
5. Open the board: `bin/job board`, then the address it prints.
6. Click **Approve spec** when the spec is right. At ship, click **Commit locally** only if an agent hasn't already committed the branch.
7. Keep passes going after your clicks: `bin/tick loop claude` in a spare terminal, or `/loop 5m /factory run`.

Gitignore `.planning/` and `.worktrees/` in the project.

Review a branch: `bin/job create <id> "<title>" --review BASE HEAD`, then `/factory run`. Look into a question with no diff ("how good is X?"): `bin/job create <id> "<title>" --investigate`. Check something already built works: `bin/job create <id> "<what to check>" --prove`. In a new project `/factory` sets itself up on first run, and Alphonse Bot can start the job from the board's chat.

## Who can do what

| Action | Agent | You, on the board |
| --- | --- | --- |
| Create, advance, gate, route, progress | yes, through `bin/job` | no need |
| Edit code in the worktree | yes, may commit | |
| Approve the spec | no | yes |
| Commit | yes, plain `git commit` | yes, one click |
| Unblock a parked job | no | yes |
| Push | yes, plain `git push` | your own step |
| Open a PR or MR | no | your own step, outside the factory |

## Where to read more

| You want | Read |
| --- | --- |
| The idea in plain words | [What is the factory](docs/what-is-factory.md) |
| Every feature, explained simply | [Features](docs/features.md) |
| A first job, step by step | [Tutorial](docs/tutorial-first-job.md) |
| One task done | [How-to guides](docs/how-to.md) |
| Every command and setting | [Commands and settings](docs/commands.md) |
| What stops an agent going wrong | [Safety](docs/safety.md) |
| The safety claim and its evidence | [Assurance case](docs/ASSURANCE_CASE.md) |
| Claude Code, OpenCode and Kiro | [Harnesses](docs/harnesses.md) |
| Changing the factory itself | [Developing](docs/developing.md) |
