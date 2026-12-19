# The problem Alphonse solves

AI coding agents are fast, but five failure modes make their work hard to trust on a team: claimed completion, scope drift, unsafe actions, context collapse and no audit trail. This page shows each failure, what Alphonse does about it, why it matters now and who benefits.

## The problem

AI coding agents are fast and capable, but out of the box they have five failure modes that make their work hard to trust at team or enterprise scale:

| Failure mode                        | What happens without a harness                                                  | What Alphonse does                                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **Claimed, not proven, completion** | The agent says “all tests pass” without running them, or after weakening them.  | The gate runs the project’s own checks and records the result with a git tree fingerprint.          |
| **Scope drift**                     | The agent builds something adjacent to what was asked.                          | A written spec, approved by a human and pinned by its SHA-256 hash, defines “done”.                 |
| **Unsafe or irreversible actions**  | Force pushes, hook bypasses, `git reset --hard`, edits to CI config or secrets. | A deny-first shell policy plus a guard hook that fails closed blocks them in every harness mode.    |
| **Context collapse on long tasks**  | One long session loses track, compacts away decisions, and mixes concerns.      | Each stage is a fresh agent with a small, stage-specific prompt and a cacheable shared prefix.      |
| **No audit trail**                  | Nobody can say who approved what, or whether state was edited.                  | An append-only audit log with an actor on every line, cross-checked against job state on each move. |

## Why this matters now

Agents already write production code. The bottleneck has moved from writing code to trusting it: reviewing it, knowing it was tested, and knowing the agent did not take a shortcut. Alphonse’s thesis, stated in `README.md`, is **”Agents do the work. You approve the steps that matter.”** It turns agent output into the same artifacts a strong engineering team produces: a spec, a passing gate, reviewed code, a PR body and an audit trail.

## Who benefits

- **Engineers** get finished, reviewed branches instead of chat transcripts to verify.
- **Reviewers** get verified findings with evidence tags (`VERIFIED (read)`, `VERIFIED (ran)`, `[ASSUMPTION]`), ready to paste into a PR.
- **Leads and security** get a fixed set of human-owned decisions, an audit log, and a policy that blocks destructive commands even when an agent runs unattended.
- **Enterprise SaaS teams** get a stage checklist covering tenant isolation, authorization, data handling, migrations, rollout, reliability and observability (`nodes/rules.md`), so every spec and review must address those concerns or say why they do not apply.
