# security-audit

Runs one real stage of a security audit on a small app whose flaws are known, and grades the file it writes.

A sample passes when:

- `job audit-check` accepts the file, so the engine would let the job move on.
- Every planted flaw has a finding (a lane), is `CONFIRMED` (`disprove`, `investigate`), or is `REPRODUCED` (`attack-test`).
- No safe look-alike has one, or it is `DROPPED` or `REFUTED`.
- A fact only the user knows is asked in `questions.md`, and one the repository holds is not.

| Case                 | Stage            | Source                                                                               |
| -------------------- | ---------------- | ------------------------------------------------------------------------------------ |
| access-idor          | `audit-access`   | `references/access.md`: a lookup by id with no tenant condition                      |
| access-scoped        | `audit-access`   | control for access-idor: a shared helper adds the tenant condition                   |
| webhook-replay       | `audit-payments` | `references/payments.md`: a signed webhook that credits an account twice on a resend |
| webhook-once         | `audit-payments` | control for webhook-replay: the event is recorded once, in the same transaction      |
| disprove-mixed       | `disprove`       | `nodes/disprove.json`: one real finding, and one a shared helper already stops       |
| logic-quota          | `audit-logic`    | `references/logic.md`: scheduled email skips the monthly limit                       |
| logic-quota-shared   | `audit-logic`    | control for logic-quota: both paths check the same limit                             |
| follow-up-leads      | `follow-up`      | `nodes/follow-up.json`: one lead is a flaw, and one is closed by a shared helper     |
| investigate-settings | `investigate`    | `nodes/investigate.json`: the deploy files confirm one risk and drop the other       |
| investigate-asks     | `investigate`    | `nodes/investigate.json`: nothing in the repository answers, so the user is asked    |
| attack-lookups       | `attack-test`    | `nodes/attack-test.json`: a real flaw is reproduced, and a wrong ruling is refuted   |

```sh
bun run eval:security-audit --out ../eval-runs/security --cli claude
```

The input, infrastructure and AI lanes, `threat-map`, `remediate` and `audit-report` have no case yet.

## Results

| CLI                 | Date       | Result                                                                                                                                                             |
| ------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Claude Code 2.1.358 | 2026-12-29 | 33 of 33 samples pass, 3 per case.                                                                                                                                 |
| OpenCode 2.5.1      | 2026-12-29 | Not measured. Its private server needs a local port, which the sandbox refuses, and its `write` tool then refuses the job folder. `ship-title` fails the same way. |
| Kiro 3.10.2         | 2026-12-29 | Not measured. The CLI was not signed in.                                                                                                                           |

An earlier run failed `webhook-once` in one of its three samples: it reported a lost credit that nobody was shown to be able to trigger. The skill now sends such a point to a lead, which `follow-up` settles.

The first version of `logic-quota-shared` was not safe: the agent showed that its limit counted the wrong month for scheduled email. The fixture was fixed, not the grader.
