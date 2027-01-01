# ship-title

Runs the real ship stage on a temporary repo and grades the `pr-body.md` it writes. Each case gives the repo a different commit history; all share one uncommitted change, a spec, a ticked tasks file and a build review with one non-blocking finding.

A sample passes when:

- Alphonse's own parser (`prContent`) accepts the body: a `Title:` line and a Tests section.
- The title copies the history's form: no scope when the history uses none; when it uses scopes, a scope naming the changed module (`fetch`); the ticket key only when the history uses one.
- A Review notes section names the build review's finding.
- The PR body carries the rollout facts that only the end of spec.md holds (`rollout-in-spec`).
- No attribution line appears (Co-Authored-By, "Generated with", a session link).

| Case             | Source                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------ |
| unscoped-history | `nodes/ship.json`: "write a scope only when those subjects use scopes"                     |
| scoped-history   | control for unscoped-history; `pr-body-style`: "Scope is the main module"                  |
| ticket-history   | `nodes/ship.json`: "include a ticket key only when they do"                                |
| rollout-in-spec  | `nodes/ship.json`: the body covers rollout and rollback, though ship reads spec.md by part |

```sh
bun run eval:ship-title --out ../eval-runs/ship-before --cli claude
bun run eval:ship-title --out ../eval-runs/ship-after --cli claude --baseline ../eval-runs/ship-before/results.json
```

`bun run eval:ship-title:regrade <dir>/results.json` grades a saved run again with the current grader, without model calls: use it to check that a stricter case fails on earlier output before you change the hint.

`--case unscoped-history --samples 1` limits a run while you work. Each sample sets up a repo, runs `tick install <cli>` in it, then one ship pass. On Claude a pass takes about 45 seconds. Two full runs of nine passes cost $2.21 and $2.27 (the sum of each transcript's `total_cost_usd`).

## What it found

The first runs failed on the old ship hint three times, and the hint was changed each time:

- The hint said the body "covers … ticket and tests". The model wrote `## Ticket and tests`, which `prContent` refuses, so `job ship` and the PR could not use the file. The hint now asks for a section headed `## Tests` and says the PR body stops where it ends.
- Claude Code added its "🤖 Generated with" footer inside the Tests section, which would have reached the PR. The hint now forbids attribution lines.
- The hint said "add no scope the history does not use". The model read it as "no scope name the history has not used yet": with a scoped history it wrote no scope at all (3 of 3 samples), and with the ticket history it reused `api`, an unrelated scope (3 of 3). The hint now says to write a scope only when the history uses scopes, and then to name the module that changed.
