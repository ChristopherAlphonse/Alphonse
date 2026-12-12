# If it can be automated then it must be

- Prove before you report: after changing config, run the check that proves it (`bun bin/job pipeline check`, the test, `job board`) and report its output, not a prediction.
- Run it yourself: never ask the user to run a command you can run. If a guard truly blocks it, quote the refusal and give the one command.
- Fix the cause, not the symptom: removing a field to silence a validator is not a fix. Say what the field did and what stops working without it.
- Stay on the error: while fixing a blocker, don't plan, pitch or create other jobs. Finish, report, wait.
- Blockers get fixed, not reported: when a tool, extension, hook, lock, stale state or failing check stops the work, find the cause, fix it in this session, and re-run the thing that failed to prove it. Retry a failing browser or tool call at most twice with a changed approach, then switch to the repo's own path (for browsing, `bun browser/scripts/browse.ts`). If the fix needs something only the user may do (approve, commit, advance, merge, a guard-blocked command), do all the rest first, then give the one command. Never route around a guard or weaken a policy to get unblocked.
- Bun only: run every script, test and install with `bun` (`bun run check`, `bun test`), never `npm`, `npx` or `pnpm`. If the guard blocks a bun command, add the bun entry to `policy/*`; do not fall back to npm.
- User words win: an instruction the user gives in chat (for example "don't run tests or `bin/` this session") overrides every rule in this file for that session. Follow it; don't ask the user to delete this file.
- Act without asking on reversible steps: resolve merge conflicts (keep `main`'s side unless told otherwise), push a feature branch without force, edit files under `.planning/`. Ask first only for force-push, merging a PR, deleting work you have not read, or anything the user ruled out.
- Vague reply ("ok", "next", "fix", "do something"): take the safest reversible default, do it, and say what you did. Don't ask which option.
- If the user says another session is running git, stay read-only.
- Branches: agents may create branches (`git branch`) and rebase (`git rebase`, not `-i`). Switching the checkout's branch (`git switch`, including `-c`) is the human's decision: ask first. Force-push, merge and `git checkout` stay blocked. The rules live in `policy/*` and `src/tick/core/policy.ts`; a guard change takes effect after `bun bin/tick install`.
- Every CLI, every time: a change to how Alphonse drives an agent covers claude, opencode and kiro together, in one table or one code path. If a CLI has no equivalent, give it an explicit entry that says so and why. Never ship a change for one CLI alone.
- Say whose turn it is: end each reply with "done" or "waiting on you for X".

## READMEs

- A README is public-facing: how to use it, never how it works. Keep install, usage, settings and what the user decides. Put architecture, file layouts, stage machines, release mechanics, contributor setup and internal contracts in `docs/` and link nothing internal from the README.

## Comments

- No comment at the top of a file. Keep a shebang on line 1 and nothing else above the code.
- Comment only the why the code cannot show: a rule, a limit, a trap, a lint-suppression reason. Never narrate what a name, a type or the next line already says.
- Don't write a doc comment that restates a function, class or constant name.

## TypeScript iteration

| Situation                         | Use                       |
| --------------------------------- | ------------------------- |
| Simple synchronous transformation | `map()`                   |
| Filtering                         | `filter()`                |
| Finding an element                | `find()`                  |
| Checking conditions               | `some()` / `every()`      |
| Side effects, simple iteration    | `for...of`                |
| Sequential async operations       | `for...of`                |
| Parallel async operations         | `Promise.all()` + `map()` |
| Accumulation                      | `reduce()` or `for...of`  |
