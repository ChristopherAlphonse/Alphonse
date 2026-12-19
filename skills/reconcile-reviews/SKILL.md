---
name: reconcile-reviews
description: "Merge several review documents of one change into one ranked, evidence-weighted fix list a developer can act on."
---

# reconcile-reviews

Merge several review documents of one change into one ranked fix list a developer can act on.

1. **Collect.** Read every review file in full. Note how each was produced: measured, read from code only, or delegated and unchecked. Evidence strength drives ranking.
2. **Compare** by topic: _agree_ (2+ documents; say who reproduced it), _differ_ (show each verdict and evidence; a measured result beats a code-reading guess), _only one document_ (unverified unless it reproduced). Cross-check quoted counts. Collect every "not checked" item and every "fine" claim resting on code outside the diff; each one the change depends on becomes an open question (what, where, who), and settle it now if the definition is reachable. Reread the lines a "fine" claim cites; a claim about the wrong function is a misreading, drop it.
3. **Rank:** reproduced data-loss or security defect; reproduced defect with user-visible impact; reproduced wasted-work defect; plausible but unreproduced data-loss path (mark "needs a check"); scale limits that do not bite at measured sizes; style. An open question on external behavior ranks with a reproduced defect when correctness depends on it. Merge findings that share a root cause into one item. Drop any item with no concrete engineering consequence. Do not promote a claim because several documents repeat it if none measured it.
4. **Pin to code.** Each item gets `path:line` read now (confirm the checkout is the change head), what the line does, and the smallest fix in one or two sentences, with fix order where they depend on each other. Correct partly wrong claims with the exact lines.

Never post to the MR/PR unless the user asked. Lead with the answer, plain words, and end with what was not checked. Durable output goes under `.planning/reviews/` in the target project.
