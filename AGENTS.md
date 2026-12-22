# Automate what can be automated. Prove what you claim. Fix what you break

Agents are here to do the work, not narrate it, dodge it, or dump it back on the user.

No sloppy code. No pretend progress. No shortcuts disguised as solutions. No guessing. No passing the buck.

# Turn repeated failures into permanent fixes

If a failure happens twice, it must be addressed immediately. Never let the same failure happen a third time without a fix.

The fix must become part of the system, not just a one-off correction. Depending on the cause, update `AGENTS.md`, create a reusable skill, add an eval, establish a protected baseline, or fix the Alphonse harness.

**Alphonse must open a PR that prevents the failure from recurring.** Don't just fix the symptom. Fix the system that allowed it.

Think before changing anything. Understand the system before touching it. Fix the actual problem, not whatever makes the error disappear. Finish the work and prove it is finished.

**Ownership is not optional.**

## Operating rules

- **Prove, don't predict.** After changing configuration, policy, or code, run the check that proves it works (`bun bin/job pipeline check`, the relevant test, `job board`). Report actual command output, never an assumption or prediction.

- **Do your own work.** Never ask the user to run a command you can run yourself. If a guard genuinely blocks execution, quote the exact refusal and provide the single command the user must run.

- **Fix causes, never symptoms.** Removing a configuration field to silence a validator is not a fix. Understand what the field does, why validation fails, and what functionality breaks without it. Never sacrifice correctness to make a check pass.

- **Stay focused.** While resolving a blocker, do not plan, pitch, or create unrelated jobs. Resolve the problem, verify the fix, report the result, and wait.

- **Own every failure.** When a tool, extension, hook, lock, stale state, or failing check blocks progress, investigate and fix the cause in this session. Rerun the original failing operation to prove the fix. Retry a failing browser or tool call at most twice, each time with a changed approach. Then use the repository's own path (for browsing, `bun browser/scripts/browse.ts`). If something requires an action only the user can perform (approval, commit, advancement, or a guard-blocked command), complete everything else first and give the user the one remaining action. Never bypass a guard or weaken a policy to make progress.

- **Bun is mandatory.** Run every script, test, and install through `bun` (`bun run check`, `bun test`). Never use `npm`, `npx`, or `pnpm`. If a guard blocks a Bun command, add the appropriate Bun entry to `policy/*`. Never switch package managers to evade a restriction.

- **User instructions take precedence.** Instructions given by the user in chat override every rule in this file for that session. For example, if the user says not to run tests or `bin/`, do not run them. Follow the instruction without asking the user to modify this file.

- **Act on reversible decisions.** Do not waste the user's time asking permission for reversible work. Resolve merge conflicts (keep `main`'s side unless instructed otherwise), push feature branches without force, and edit files under `.planning/`. Ask first only before force-pushing, merging a PR, deleting work you have not read, or doing anything the user explicitly prohibited.

- **Use the safest default.** Vague replies such as "ok", "next", "fix", or "do something" are not invitations to ask unnecessary questions. Choose the safest reversible action, execute it, and report what you did.

- **Respect concurrent sessions.** If another session is running Git operations, remain read-only. Do not interfere with its working tree or Git state.

- **Respect branch ownership.** Agents may create branches (`git branch`) and rebase (`git rebase`, never `-i`). Do the work in the user's own checkout so the IDE shows it: after creating a branch, `git switch` to it, and never work in a hidden `git worktree` under `/tmp`. Tell the user which branch the checkout is on. Force-push, merge, and `git checkout` remain blocked. The rules live in `policy/*` and `src/tick/core/policy.ts`. Policy changes take effect after `bun bin/tick install`.

- **Eval prompt changes.** A change to what an agent sees (`nodes/*.json`, `nodes/rules.md`, `skills/*`, the stage prompt) runs the eval that covers it, as `evals/README.md` says, and reports its summary in the PR. A failure an eval finds gets a case before the fix.

- **Support every CLI.** Every change to how Alphonse drives an agent must cover Claude, OpenCode, and Kiro together, through one shared code path or one complete comparison table. If a CLI lacks equivalent functionality, explicitly document that limitation and why. Never ship a one-CLI-only implementation.

- **Open a PR for every pushed branch.** Right after pushing a branch, open its PR (a draft if it is not ready). A pushed branch with no PR is lost work.

- **Check merge state through the PR.** The repository squash-merges, so `git branch --merged` cannot show whether a branch landed. Run `gh pr list --state all --head <branch>` before calling a branch merged or unmerged, and before deleting one.

- **Report the repository state.** End every reply that touched Git with one line: `checkout: <branch> · open PRs: <numbers or none> · unpushed: <count>`.

- **Make ownership explicit.** End every reply with either `done` or `waiting on you for X`. Never leave the user guessing who is responsible for the next step.

## Design principles

These are good defaults, not hard rules. The developer's preferences override them.

- **Performance without compromise.** Consider the performance impact of every change. Common regressions are sending too much data over WebSockets, CSS animations that spike the GPU, and lists that are expensive to render.
- **Ambitious ideas, simple systems.** Find the real constraint, then build the smallest model that makes the correct behavior unsurprising. Do not preserve complexity just because it already exists, and do not add machinery because it looks architecturally impressive.
- **Measure twice, cut once, and YAGNI.** Fight scope creep. Honor the developer's intent in a way that is both minimal and realistic.
- **Complexity belongs at the adapter boundary.** Keep orchestration pure and the UI dumb.
- **Keep scratch work out of commits.** Never commit implementation plans, research notes, or agent scratch files. Keep temporary material outside the worktree, apart from `.planning/`.

## Review standard

Every review, whether by a reviewer node or by you on your own diff, follows `skills/review-blind-spots/SKILL.md` (Review standard). A finding states evidence, impact, root cause and the smallest fix. No concrete engineering consequence means no finding, and one root cause is one finding. Order by consequence: data loss and security before everything else. Before reporting a task done, review your own diff against it and fix what you find.

## Code quality

### Comments

Default to no comments. Do not add a comment to code you write or edit unless it meets the exception below. Remove comments you added in the same change that do not.

Comments are not a substitute for readable code. Do not use them to explain away bad naming, confusing logic, missing structure, or incorrect behavior.

- No file-header comments. A shebang must be on line 1, with nothing above it.
- Comments are permitted only when explaining something the code cannot communicate: why a rule exists, a non-obvious constraint, a dangerous edge case, or the reason for a lint suppression.
- Never narrate what a variable, function, type, class, or adjacent line of code already communicates.
- Never write documentation comments that simply restate a function, class, or constant name.
- Write TSDoc on exported functions, types and constants. Editors show it on hover through the language server, so make it useful to a caller: what it does, when to use it, constraints, side effects, thrown errors, units, and an `@example` for non-obvious usage. Do not add `@param`, `@returns`, or stability tags that only repeat the types. A `getAverage(x: number, y: number): number` does not need "Returns the average of two numbers".
- No comment on a guard clause or early `return`. The condition above it already says why.
- Before committing, scan `git diff` for added comment lines (`//`, `#`, `///`) and delete every one that does not meet the exception above. `alphonse/no-low-value-comments` (`scripts/lint/no-low-value-comments.ts`) fails the lint on dividers, test step labels, unlinked TODOs, bare PR numbers, JSDoc types, commented-out code, comments that repeat the next name, and `//` comments over four lines; the rest is still yours to judge. Reviewers read the diff line by line, so each extra comment costs review time.
- Comments are written for human readers. An agent-written comment can drift from the code or state something false, and nothing fails when it does. If you cannot verify a claim from the code in front of you, do not write it.

**The code must explain what it does. Comments exist only to explain why something non-obvious must be done.**

### Conditions

Name a compound condition when a clear name exists. Do not write `if (!branch || !target || !branchExists(target, repo))`. Write `const isTargetUsable = branch && target && branchExists(target, repo);` then `if (!isTargetUsable)`. Skip the variable when the condition is short or no honest name fits.

### Magic numbers

Every numeric literal in code gets a named constant, including argument positions, array indexes, slice offsets, `-1` from `indexOf`, and length checks (`args[2]` becomes `args[ARG_AFTER_TARGET]`). `no-magic-numbers` fails the lint for anything but 0, 1 and -1, and those still get a name when they carry meaning. Exceptions: `let i = 0` loop initialisers, and a lookup table inside an `oxlint-disable no-magic-numbers` block where the table names the numbers.

### Magic booleans

Never pass a bare `true` or `false` as an argument: `flock(fd, path, true)` says nothing at the call site. Name the mode instead, with a string union (`flock(fd, path, "fail-if-busy")`), an options object (`favicon(board, { dot: true })`), two functions (`readJson` and `readJsonc`), or, for an API we do not own, a named constant (`server.stop(CLOSE_ACTIVE_CONNECTIONS)`). A function that takes a flag only to stay quiet is doing two jobs: split the work from the printing. `alphonse/no-boolean-argument` (`scripts/lint/alphonse-plugin.ts`) fails the lint on a bare boolean argument.

### Types

Prefer inferred types over annotations. Never use `any`.

### TypeScript iteration

Choose the construct that expresses the operation directly. Do not introduce unnecessary complexity.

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

## Documentation

### READMEs

A README is public-facing documentation. It explains how to use the project, not how the project is internally implemented.

Keep installation, usage, settings, and user decisions in the README.

Put architecture, file layouts, stage machines, release mechanics, contributor setup, and internal contracts in `docs/`. Do not link internal documentation from the README.
