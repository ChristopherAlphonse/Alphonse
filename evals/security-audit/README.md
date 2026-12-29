# security-audit

Runs one real stage of a security audit on a small app whose flaws are known, and grades the file it writes.

A sample passes when:

- `job audit-check` accepts the file, so the engine would let the job move on.
- Every planted flaw has a finding (a lane), or is `CONFIRMED` (`disprove`).
- No safe look-alike has one, or it is `DROPPED`.

| Case           | Stage            | Source                                                                               |
| -------------- | ---------------- | ------------------------------------------------------------------------------------ |
| access-idor    | `audit-access`   | `references/access.md`: a lookup by id with no tenant condition                      |
| access-scoped  | `audit-access`   | control for access-idor: a shared helper adds the tenant condition                   |
| webhook-replay | `audit-payments` | `references/payments.md`: a signed webhook that credits an account twice on a resend |
| webhook-once   | `audit-payments` | control for webhook-replay: the event is recorded once, in the same transaction      |
| disprove-mixed | `disprove`       | `nodes/disprove.json`: one real finding, and one a shared helper already stops       |

```sh
bun run eval:security-audit --out ../eval-runs/security --cli claude
```

The input, infrastructure and AI lanes, `threat-map`, `remediate` and `audit-report` have no case yet.
