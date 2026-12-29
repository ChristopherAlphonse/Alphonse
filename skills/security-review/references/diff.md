# Security pass on a diff

For a code review, not an audit: write findings in the review's own one-line form, never as a lane file. The evidence bar in `SKILL.md` still decides what counts, and no finding is a normal result.

## Light pass

Ask these of the changed lines. Open another file only to see whether something already stops the problem.

1. **Entry point:** does the diff add or open up a route, action, job, webhook or upload? Which line checks who may call it?
2. **Input:** does a value from a request, file, message or model reach a query, shell, path, URL, HTML or template without a parameter, an allowed list or escaping?
3. **Ownership:** does each new read or write by id take its owner or tenant from the session, not from the request?
4. **Weakened control:** does the diff remove, loosen, skip or reorder a check, limit, signature or escape?
5. **Exposure:** does a secret or private data end up in code, logs, errors, responses or a shared cache?
6. **Supply chain:** does the diff add a package, install script, CI action or remote code, or widen a permission?
7. **Repeats:** can the same request, sent twice or at once, apply its effect twice?

## Deep trace

Only when the job names sensitive paths in the diff. For each of them, follow every untrusted value from its entry point to where it is used, through every caller of the changed code, and check that the control runs on each path. Cover tenant isolation, role checks, session and token handling, and private data in logs.
