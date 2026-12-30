# How a job moves

A job sits in one stage at a time. Each move needs evidence in a file, except the moves that mention you, which wait for a click on the board.

```mermaid
stateDiagram-v2
    [*] --> shape
    shape --> spec: shape.md says READY
    shape --> rejected: rejection.md
    spec --> build: you approve the spec
    build --> gate: job status READY
    gate --> build_review: GATE PASS
    gate --> repair: GATE FAIL
    repair --> gate: job status READY
    repair --> build: REWORK (the work itself is missing)
    build_review --> polish: VERDICT PASS
    build_review --> ship: VERDICT PASS, nothing to polish
    build_review --> build: CHANGES (a verified blocker)
    polish --> gate: job status DONE
    polish --> build: REWORK
    gate --> ship: GATE PASS after polish
    ship --> ready: a commit exists (your click or an agent)
    ready --> [*]
    rejected --> [*]
    build --> needs_human: BLOCKED
    repair --> needs_human: BLOCKED
    gate --> needs_human: rounds used up
    needs_human --> build: you click Unblock
```

The diagram shows the full route. A new build job starts at `spec` instead: shape and spec overlap, so the spec opens with the shape decisions and `shape` is skipped. `create --full` keeps `shape`. `create --quick` runs spec, build, gate and ship only, skipping build review and polish.

A stage you add from the catalog after `build` can also return the job to `build`, with `REWORK` and a cited finding.

A prove job has one stage: `prove` ends at `ready` when `uat.md` says `STATUS: PASS`, and at `failed` when it says `STATUS: FAIL`.

A security audit has its own route and edits no code: `threat-map`, the review lanes, `trace-flows`, `challenge`, `follow-up`, `disprove`, `investigate`, `attack-test`, `remediate`, `audit-report`, then ready. The engine refuses a move when a file cites code that is not in the audited commit, skips a category or an entry point, or leaves a finding or a lead without a ruling. `investigate` may stop once to ask you for facts that are not in the code. See [Workflows](workflows.md).

Each stage agent gets its compact skill text from `skills/` straight in its prompt, so Alphonse needs no other installed skill. `bin/tick setup` merges the harness policy into `.claude/settings.local.json`.

## Further reading

| You want                            | Read                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------------- |
| Every board control and shortcut    | [Using the board](board-ui.md)                                                        |
| How the board chat works            | [Alphonse Bot](bot.md)                                                                |
| Commands and settings               | [Command reference](cli-reference.md), [Configuration reference](config-reference.md) |
| The orchestrator's contract         | [SKILL.md](../SKILL.md)                                                               |
| The rules each stage agent follows  | [nodes/rules.md](../nodes/rules.md)                                                   |
| The safety claim and its evidence   | [Assurance case](../ASSURANCE_CASE.md)                                                |
| What the board chat assistant knows | [board-agent.md](../board-agent.md)                                                   |
| The browser skill's internals       | [Browser internals](browser.md)                                                       |
| How releases and versions work      | [Releases](releases.md)                                                               |
| Technical guide                     | [Alphonse technical guide](technical-handoff.md)                                      |

The ship stage only writes `pr-body.md`. The board's Open PR/MR button then pushes the job branch and opens or updates the PR/MR from it (see `docs/dashboard.md`).
