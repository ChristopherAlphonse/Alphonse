---
name: pr-body-style
description: "Write a short, business-focused PR/MR description that matches the real diff: outcome, validation and non-obvious context."
---

# pr-body-style

Short, business-focused, accurate to the real change. Reviewers can read the diff; the body explains outcome, validation and non-obvious context.

Find the target without asking: the named branch or URL, else the current branch against the default branch (`git log origin/<base>..HEAD --oneline`, `git diff origin/<base>..HEAD --stat`). No diff: say so and stop. Use the host's own vocabulary (PR on GitHub, MR on GitLab) and its CLI (`gh`, `glab`), never `curl`.

**Title:** Conventional Commits, `type(scope): description`, lowercase, imperative, no trailing period. Types: feat, fix, docs, refactor, test, chore, perf, ci, build, revert. Scope is the main module, or `repo` for cross-cutting. Prefer the latest commit subject when it already fits.

**Body:** keep the repo's template headings. Lead with the user or operational outcome. Then validation: the commands you ran and their result, CI status, or a manual check. Link a ticket only if the org uses one and the user gave it; never invent one. No speculative benefits, future work or unrelated cleanup.

**Verify locally before publishing a code change:** discover the repo's own commands (`Makefile`, `package.json`, `justfile`, CI config) and run typecheck, lint and the tests for what changed. After a manifest change, run the install and commit the lockfile; regenerate and commit generated artifacts. Record what ran for the body.

In Alphonse the ship stage commits locally with a Conventional Commits message and pushes only when the user asked; it never opens or merges a PR/MR.
