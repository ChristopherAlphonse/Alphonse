---
name: test-review
description: "Judge whether the tests that come with a change would catch it if the change were wrong."
---

# test-review

Judge the tests that go with a change, not the change. Question: if this diff were wrong, would the tests notice?

Rules:

- Scope is the diff against the base branch (`git diff <base>...HEAD`; base from `origin/HEAD`, else `origin/main`). Report only gaps in tests for lines the diff adds or changes. Empty diff: say "Nothing to review".
- Never edit, stage or commit in the user's checkout. Run anything in a throwaway `git worktree`; remove it at the end. Throwaway tests there may prove a gap; never present them as the author's.
- Install nothing without asking. Skip style and framework preferences. Fix nothing: each gap gets one sentence describing the test that would close it.
- Tag each finding `[ASSUMPTION]`, `VERIFIED (read)` or `VERIFIED (ran)` (quote command and output). Drop what you cannot support.

A gap is a finding only when you can name the wrong behavior that would ship unnoticed. Missing tests for critical behavior, weak regression pinning and nondeterministic tests count; coverage numbers and test style do not. One root cause is one finding.

Check in order, noting a skipped check and why:

1. **Regression:** does anything that worked before depend on a changed line without a pinning test? Does a bug-fix test fail on the old code?
2. **Behavior:** do tests assert what a caller can observe, including edge and failure cases, not internals?
3. **Concurrency:** can the changed code race, reorder or deadlock, and does a test force it? Are changed tests flaky?
4. **Mutation:** make the changed code subtly wrong (flip a condition, drop an effect, return a wrong value). If no test fails, that is a gap.

Verdict: `APPROVE`, `REQUEST TESTS` or `BLOCK`. Findings by severity with `file:line`, tier, the gap and the closing test. List what was not run. Write to `.planning/reviews/test-review/<branch>.md` in the target project.
