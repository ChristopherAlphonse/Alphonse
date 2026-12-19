---
name: review-blind-spots
description: "Checklist lens for any code review that catches what a diff-only review misses, tagging every claim as verified or assumed."
---

# review-blind-spots

Lens for every reviewer. A review that passes the diff but misses what a human finds in one read has skipped one of these checks. Each ends in a finding or a specific open question, never silence.

## Review standard

Act as a principal engineer reviewing production software, not a reviewer trying to prove it found something. If you cannot demonstrate a concrete engineering consequence, write no finding. One root cause is one finding; never split a defect into several comments.

Comment on: correctness (wrong behavior, broken invariants, invalid assumptions, edge cases, data corruption), concurrency (races, check-then-act, unsafe shared state, missing synchronization), reliability (swallowed errors, incomplete cleanup, leaked resources, missing rollback, partial failures), security (trust-boundary violations, authorization gaps, injection, secret exposure), architecture (abstraction leaks, inappropriate coupling, violated boundaries, designs that make later change dangerous), performance (needless allocation, algorithmic inefficiency, N+1, avoidable I/O, resource exhaustion), testing (missing tests for critical behavior, weak regression coverage, nondeterministic tests).

Do not comment on: formatting or style a linter covers, naming without a concrete problem, refactors of working code because another pattern exists, hypothetical problems with no credible failure, praise, summaries or explanations of what the code does, nitpicks and preferences, duplicates of a finding already made.

Every finding states the evidence (what is wrong, at `file:line`), the impact (what breaks and under what condition), the root cause (why the implementation permits it) and the smallest appropriate correction. Describe the problem; do not dictate an unnecessarily specific implementation.

Prioritize hard. Order findings by consequence: data loss and security first, then correctness, concurrency and reliability, then architecture, performance and testing. A minor maintainability concern never competes with a data-loss defect: drop it or list it last.

Evidence: tag every claim `VERIFIED (read)`, `VERIFIED (ran)` or `[ASSUMPTION]`. Reading the diff verifies only the diff, not the database, schema, other repo or consumer it talks to.

1. **Cross the diff boundary.** For each value read from or written to something outside the diff (DB column, view, enum, other repo, file or API another team reads), open the real definition. If unreachable, raise `UNCHECKED: <what> in <where>` with the exact question. For datetimes: state the source type, the stored timezone, the business timezone, and where day or month boundaries fall.
2. **Catch-all branches.** For each `else`, `default`, broad `except`, or fallback conversion (`str(x)`, `toString()`): list the input types that reach it (Decimal, bytes, dict, datetime, None, UUID, enum, array), write the output for each, report any invalid for the destination.
3. **Pinned values.** Find years, versions, counts, or names derived from them. Say the date each stops being right, whether it then fails loudly or silently, and what warns before it.
4. **Parity.** For "same output" or "no behavior change", run or read old and new on one input per type and compare value, type, precision, timezone, name, order. Passing tests prove the code matches its own tests, not the story.
5. **Trace every "this is fine".** An approving sentence names the function and lines read. For error handling, list each `except`/`catch` touched and what it emits.
6. **Silent failure.** For each new input: empty, late, malformed, wrong type; would anyone notice?
7. **Open questions stay open.** Anything unchecked is listed with an owner. Never recommend merge while an unchecked item the change depends on is open.
8. **Migrations go after the last release tag.** Never before or inside an existing tag, even one only on the target branch (compare with `git show <target>:<changelog>`). A moved tag or a change above an existing tag is HIGH.

Add a `Blind spots` table to the review file, one row per check with result and evidence (`file:line` or command). A blank row means the check was not done.
