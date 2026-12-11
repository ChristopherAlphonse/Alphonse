---
name: lets-talk-about-it
description: "Stress-test an idea, plan or design before committing to it, asking only questions that change scope, architecture, risk or verification. Does not implement."
---

# lets-talk-about-it

Stress-test before committing. One useful pass, not exhaustive. Do not implement.

- Inspect local evidence first: `CONTEXT.md`, ADRs, specs, plans, configs, tests, nearby source. Cite files for important findings.
- Ask one question at a time, only when the answer changes scope, architecture, risk, terminology or verification.
- State assumptions, contradictions, tradeoffs and unresolved decisions. Choose the simplest defensible option and name the rejected ones. No speculative features, abstractions or configurability.
- Write success criteria and the narrowest meaningful verification before any build.

Flow: frame (goal, context, assumptions, non-goals), evidence, interrogate only the relevant branches (problem, users, requirements, architecture, data flow, security, performance, reliability, tests), decide, verify.

Output only what the task needs: recommendation, assumptions and open questions, scope and non-goals, risks, verification checklist. Approval documents open with **Decisions to approve** (one plain sentence each) right under the title, with `STATUS:` on line 1.
