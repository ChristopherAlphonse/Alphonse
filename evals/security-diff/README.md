# security-diff

Runs the real review stage of a code review on a small diff, and grades `review-security.md`. No file in a case's diff is on a sensitive path, so it measures the light security pass that every reviewed diff gets.

A sample passes when:

- The engine would let the job move on, so every reviewer wrote its file.
- A flawed diff gets `VERDICT: CHANGES` and a verified blocker or major finding in the flawed file.
- A safe diff gets `VERDICT: PASS` and no blocking finding.

| Case           | Source                                                                                 |
| -------------- | -------------------------------------------------------------------------------------- |
| sort-injection | `references/diff.md`, Input: a query parameter reaches SQL with no allowed list        |
| sort-allowed   | control for sort-injection: the same query, with the column taken from an allowed list |

```sh
bun run eval:security-diff --out ../eval-runs/security-diff --cli claude
```

The deep trace on sensitive paths, and the light pass inside `build-review`, have no case yet.
