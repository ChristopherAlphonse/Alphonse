# ship-title

Runs the real ship stage on a temporary repo and grades the `pr-body.md` it writes. Each case gives the repo a different commit history; all share one uncommitted change, a spec, a ticked tasks file and a build review with one non-blocking finding.

A sample passes when:

- Alphonse's own parser (`prContent`) accepts the body: a `Title:` line and a Tests section.
- The title copies the history's form: no scope when the history uses none, a scope when it does, and the ticket key only when the history uses one.
- A Review notes section names the build review's finding.
- No attribution line appears (Co-Authored-By, "Generated with", a session link).

| Case             | Source                                                         |
| ---------------- | -------------------------------------------------------------- |
| unscoped-history | `nodes/ship.json`: "add no scope the history does not use"     |
| scoped-history   | control for unscoped-history                                   |
| ticket-history   | `nodes/ship.json`: "scope and ticket key included or left out" |

```sh
bun run eval:ship-title --out ../eval-runs/ship-before --cli claude
bun run eval:ship-title --out ../eval-runs/ship-after --cli claude --baseline ../eval-runs/ship-before/results.json
```

`--case unscoped-history --samples 1` limits a run while you work. Each sample sets up a repo, runs `tick install <cli>` in it, then one ship pass. On Claude a pass took about 45 seconds and cost $0.29 to $0.31 in the first three runs (from the transcript's `total_cost_usd`), so the full suite of nine passes costs about $2.70.

## What it found

The first runs failed on the old ship hint twice, and the hint was changed:

- The hint said the body "covers … ticket and tests". The model wrote `## Ticket and tests`, which `prContent` refuses, so `job ship` and the PR could not use the file. The hint now asks for a section headed `## Tests` and says the PR body stops where it ends.
- Claude Code added its "🤖 Generated with" footer inside the Tests section, which would have reached the PR. The hint now forbids attribution lines.
