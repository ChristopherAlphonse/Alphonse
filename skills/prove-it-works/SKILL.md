---
name: prove-it-works
description: "Before saying a task is done, verify the real result directly at the source against every requirement, not by compile success or reports."
---

# prove-it-works

After finishing, check the real result directly before saying it is done. "It compiles", a status report, a cached copy, file timestamps or another agent's "it worked" are not proof.

1. Re-read the request and list each thing that must be true: the exact outputs, values, paths and formats named.
2. Check each at the source: ask the system whether a process runs; read the value from where it lives; run the feature as a user would; look at the actual changes.
   - A test you wrote or kept must fail when you break the behavior (wrong return, skipped effect) and survive an internal-only refactor. Otherwise tighten it or delete it.
   - A number you measured (speedup, latency, count) needs its limiter named and proof it measured the changed work (same inputs, warm vs cold cache, the code path reached).
3. When a check fails, doubt the check first: right place, right way. Then fix whichever is wrong.
4. Script the check when you can, run it, keep the output where the user can see it.
5. Report what you checked and how. State plainly anything you could not check.
6. Last, write a UAT document in the job folder: numbered steps a person follows to confirm it works, each with the expected result. Skip only when there is nothing to test, and say so.
