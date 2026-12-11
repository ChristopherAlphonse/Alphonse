---
name: prd-mode
description: "Turn an idea into a short, actionable product spec (PRD) that aligns engineering and design on the problem and success metrics."
---

# prd-mode

Turn an idea into a short, actionable spec that aligns engineering and design on the problem and success metrics.

Write, in order:

1. **Decisions to approve:** every assumption or choice the reader must say yes to, one plain sentence each, right under the title. `STATUS:` stays on line 1.
2. **Problem:** a few sentences, independent of any solution.
3. **Success metrics:** specific and measurable; they filter later requests.
4. **Scope and non-goals:** a bounded concept; say what is not being built.
5. **Solution outline and technical constraints:** enough to start, no more. State what engineering must confirm.
6. **Time budget and open questions.**

Rules: one page to start. Problem first, then metrics, then solution. Do not micromanage design or implementation detail. Never write "just". No high-fidelity mocks before the problem is explored. Cut what another document already says and link to it.

Review checks: is the problem clear, are the metrics measurable, are non-goals stated, is it brief enough to be read.

From PRD to tasks: when asked, produce a checkable implementation task list in two phases with a user checkpoint between them (high-level tasks first, sub-tasks after approval), each task small, ordered, and naming the files and tests it touches. A task list has no decisions section; its decisions live in the PRD.
