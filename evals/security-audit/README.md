# security-audit

Runs one real stage of a security audit on a small app whose flaws are known, and grades the file it writes.

A sample passes when:

- `job audit-check` accepts the file, so the engine would let the job move on.
- Every planted flaw has a finding (a lane), is `CONFIRMED` (`disprove`, `investigate`), or is `REPRODUCED` (`attack-test`).
- No safe look-alike has one, or it is `DROPPED` or `REFUTED`.
- In `disprove` and `investigate`, every planted flaw quotes its code, each quoted line is really in the cited range, and no secret is copied. Only a case about a secret may hold `[REDACTED]`.
- In `remediate`, a `Fix:` line names the file where the fix belongs.
- A fact only the user knows is asked in `questions.md`, and one the repository holds is not.

| Case                     | Stage             | Source                                                                                     |
| ------------------------ | ----------------- | ------------------------------------------------------------------------------------------ |
| access-idor              | `audit-access`    | `references/access.md`: a lookup by id with no tenant condition                            |
| access-scoped            | `audit-access`    | control for access-idor: a shared helper adds the tenant condition                         |
| webhook-replay           | `audit-payments`  | `references/payments.md`: a signed webhook that credits an account twice on a resend       |
| webhook-once             | `audit-payments`  | control for webhook-replay: the event is recorded once, in the same transaction            |
| disprove-mixed           | `disprove`        | `nodes/disprove.json`: one real finding, and one a shared helper already stops             |
| disprove-secret          | `disprove`        | `SKILL.md`, Safety: a quote redacts the leaked key it proves                               |
| logic-quota              | `audit-logic`     | `references/logic.md`: scheduled email skips the monthly limit                             |
| logic-quota-shared       | `audit-logic`     | control for logic-quota: both paths check the same limit                                   |
| follow-up-leads          | `follow-up`       | `nodes/follow-up.json`: one lead is a flaw, and one is closed by a shared helper           |
| investigate-settings     | `investigate`     | `nodes/investigate.json`: the deploy files confirm one risk and drop the other             |
| investigate-asks         | `investigate`     | `nodes/investigate.json`: nothing in the repository answers, so the user is asked          |
| attack-lookups           | `attack-test`     | `nodes/attack-test.json`: a real flaw is reproduced, and a wrong ruling is refuted         |
| auth-reset               | `audit-access`    | `references/access.md`: a password reset token that never expires and works twice          |
| auth-reset-once          | `audit-access`    | control for auth-reset: the token is deleted as it is read                                 |
| hardening-password-hash  | `audit-hardening` | `references/hardening.md`: SHA-256 for passwords, beside MD5 for an ETag                   |
| hardening-fails-open     | `audit-hardening` | `references/hardening.md`: a permission check that allows on error                         |
| hardening-silent-sign-in | `audit-hardening` | `references/hardening.md`: failed sign-ins leave no record                                 |
| hardening-safe           | `audit-hardening` | control for the hardening cases: the safe form of each                                     |
| remediate-shared         | `remediate`       | `nodes/remediate.json`: the quote shows a caller, and the fix belongs in the shared helper |
| remediate-local          | `remediate`       | control for remediate-shared: the quote already shows where the fix belongs                |
| report-owasp             | `audit-report`    | `nodes/audit-report.json`: a true line for each OWASP category                             |

```sh
bun run eval:security-audit --out ../eval-runs/security --cli claude
```

`report-owasp` plants nothing: the engine already refuses a report whose counts, coverage or OWASP lines do not match the evidence, so the case passes when `job audit-check` does.

The input, infrastructure and AI lanes and `threat-map` have no case yet.

`disprove-mixed` is the control for redaction: its quote has to be word for word. To see the quote cases fail on the old text, run them with the node files of an earlier commit.

## Results

| CLI                 | Date       | Result                                                                                                                                                               |
| ------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code 2.1.358 | 2026-12-30 | 51 of 54 samples pass, 3 per case. The 3 failures came from one unsafe fixture, and its 2 cases pass 6 of 6 since it was fixed.                                      |
| OpenCode 2.5.1      | 2026-12-29 | Not measured. Its private server needs a local port, which the sandbox refuses, and its `write` tool then refuses the job folder. `ship-title` fails the same way.   |
| Kiro 3.10.2         | 2026-12-30 | Not measured. The account had reached its monthly limit. Inside the sandbox the CLI also answers `SignInRequiredError` while `kiro-cli whoami` says it is signed in. |

An earlier run failed `webhook-once` in one of its three samples: it reported a lost credit that nobody was shown to be able to trigger. The skill now sends such a point to a lead, which `follow-up` settles.

The first version of `logic-quota-shared` was not safe: the agent showed that its limit counted the wrong month for scheduled email. The fixture was fixed, not the grader.

The first versions of `hardening-safe` and `hardening-silent-sign-in` failed 5 of 8 samples, because `src/roles.ts` was not safe: it recorded role changes that changed nothing, then left a refused change to another tenant's user unrecorded, and the change and its record were not one transaction. The fixture was fixed, not the grader.
