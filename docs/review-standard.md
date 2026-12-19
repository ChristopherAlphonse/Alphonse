# Review standard

Every review in Alphonse, from a reviewer node or from an agent checking its own diff, follows one rule: a finding exists only if you can show what breaks. This page lists what earns a comment, what doesn't, and where the rule is enforced.

## What earns a comment

A finding falls into one of seven categories. Each names a defect that has a consequence.

| Category     | Examples                                                                                       |
| ------------ | ---------------------------------------------------------------------------------------------- |
| Correctness  | Incorrect behavior, broken invariants, invalid assumptions, edge cases, data corruption        |
| Concurrency  | Races, check-then-act problems, unsafe shared state, missing synchronization                   |
| Reliability  | Swallowed errors, incomplete cleanup, leaked resources, missing rollback, partial failures     |
| Security     | Trust-boundary violations, authorization gaps, injection, secret exposure                      |
| Architecture | Abstraction leaks, inappropriate coupling, violated boundaries, designs that make change risky |
| Performance  | Needless allocation, algorithmic inefficiency, N+1 operations, avoidable I/O, exhaustion       |
| Testing      | Missing tests for critical behavior, weak regression coverage, nondeterministic tests          |

## What does not earn a comment

- Formatting or style that a linter covers.
- Naming without a concrete problem.
- Refactors of working code because another pattern exists.
- Hypothetical problems with no credible failure.
- Praise, summaries and explanations of what the code does.
- Nitpicks, personal preferences and duplicates of an existing finding.

## What a finding states

Each finding carries four parts:

1. **Evidence**: what is wrong, at `file:line`.
2. **Impact**: what breaks, and under what condition.
3. **Root cause**: why the implementation permits it.
4. **Smallest fix**: the least change that closes it, without dictating the implementation.

If you can't show a concrete engineering consequence, write no finding. One root cause is one finding, so a single defect never becomes several comments.

## SOLID and module size

The architecture role reports a SOLID violation only with the change it makes dangerous: more than one reason to change (single responsibility), new behaviour that needs edits to existing branching (open/closed), a subtype that breaks its contract (Liskov), callers forced to depend on methods they never use (interface segregation), or business logic bound to a concrete client or process call (dependency inversion).

Size is enforced by the linter, not by reviewers. `max-lines` (650 non-blank, non-comment lines, tests exempt) and `max-params` (5) are errors in `.oxlintrc.json`, so `bun run check` and CI fail on a new oversized file or long parameter list. `browser/extension/background.js` has its own 700-line baseline override until it is split.

## How findings are ranked

Findings are ordered by consequence: data loss and security first, then correctness, concurrency and reliability, then architecture, performance and testing. A minor maintainability concern never competes with a data-loss defect.

## Where the rule is enforced

| Place                                                    | What it does                                                                     |
| -------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `AGENTS.md`, "Review standard"                           | Applies the rule to every agent, including the self-review before a task is done |
| `skills/review-blind-spots/SKILL.md`                     | The lens every reviewer role reads; holds the full text                          |
| `nodes/review.json`                                      | Code review board: `review` stage output format and ordering                     |
| `nodes/build-review.json`                                | Build board: the single `build-review` reviewer                                  |
| `skills/qa-review`, `test-review`, `architecture-review` | Each role's own bar for a finding                                                |
| `skills/reconcile-reviews/SKILL.md`                      | Merges findings that share a root cause and drops those with no consequence      |

A change to the standard goes in `skills/review-blind-spots/SKILL.md` first, then the node prompts. Regenerate `src/tick/run/test/fixtures/stage-prompts.golden.txt` with `UPDATE_GOLDEN=1 bun test src/tick/run/test/prompt.test.ts` and review the diff, because a node change alters the stage prompts.

See [Workflows](workflows.md) for the boards these stages belong to.
