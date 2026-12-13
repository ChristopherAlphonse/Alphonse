---
name: prd-mode
description: "Turn an idea into a short, actionable product spec (PRD) that aligns engineering and design on the problem and success metrics."
---

# prd-mode

Turn an idea into a short, actionable spec that aligns engineering and design on the problem and success metrics.

Write, in order, skipping a section only when it does not fit:

1. **Overview:** the `**TL;DR:**` line: what is being built and why in one or two sentences, plus the estimated effort. `STATUS:` stays on line 1.
2. **Decisions to approve:** every assumption or choice the reader must say yes to, one plain sentence each.
3. **Behavior:** the problem, independent of any solution, then what changes and how it works. Mark existing behavior apart from proposed behavior.
4. **Constraints and non-goals:** security, compatibility, failure behavior, and what is not being built.
5. **Acceptance criteria:** observable, measurable conditions that prove completion; they also filter later requests.
6. **Implementation notes:** files, services and constraints engineering must confirm; enough to start, no more.
7. **Open questions:** unresolved decisions and known issues, left visible.

Rules: maximum understanding, minimum reading; one page to start, readable in two minutes. Plain words, short bullets and compact tables; say each fact once across sections. Keep exact numbers, statuses, API contracts, file names and identifiers. Separate requirements from recommendations. Never invent a decision, result or criterion, and never decide an open question for the user. Do not micromanage design or implementation detail. Never write "just". No high-fidelity mocks before the problem is explored. Cut what another document already says and link to it.

Review checks: are purpose and decisions clear in two minutes, can an implementer see exactly what changes, can completion be verified, are risks and open questions kept, is anything repeated, is it shorter without being ambiguous.

From PRD to tasks: when asked, produce a checkable implementation task list in two phases with a user checkpoint between them (high-level tasks first, sub-tasks after approval), each task small, ordered, and naming the files and tests it touches. A task list has no decisions section; its decisions live in the PRD.
