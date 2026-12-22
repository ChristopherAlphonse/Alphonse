# Evidence index

This index maps each topic in the guide to the files that back it, so you can check any claim against the code.

| Topic                        | Primary files                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| Orchestrator contract        | `SKILL.md`                                                                                        |
| Stage rules                  | `nodes/rules.md`, `nodes/*.json`, `nodes/catalog/*.json`, `skills/`                               |
| Job state and audit          | `src/job/state.ts`, `src/lib/time.ts`, `src/job/logic/integrity.ts`, `src/job/logic/enforce.ts`   |
| Gate and test protection     | `src/job/commands/gate.ts`, `src/job/logic/oracle.ts`, `src/lib/config.ts`                        |
| Human-only actions           | `src/job/commands/shared.ts`, `src/board/server/routes-post.ts`                                   |
| Board security               | `src/board/server/security.ts`, `pages.ts`, `handler.ts`, `src/board/process/lifecycle.ts`        |
| Guard and policy             | `bin/guard.ts`, `bin/guard-lib/`, `policy/`, `src/tick/core/policy.ts`, `src/tick/files/guard.ts` |
| Harness adapters             | `src/tick/files/agents.ts`, `src/tick/run/`, `docs/harnesses.md`, `docs/guard-hooks.md`           |
| Browser                      | `browser/`, `docs/browser.md`, `docs/browser-security.md`                                         |
| VS Code                      | `vscode/extension.js`, `vscode/package.json`, `vscode/README.md`                                  |
| CI, release and supply chain | `.github/workflows/`, `scripts/ci/`, `.github/dependabot.yml`, `docs/releases.md`                 |
| Commit message hook          | `.githooks/commit-msg`, `scripts/check-commit-message`                                            |
| Formal security argument     | `ASSURANCE_CASE.md`                                                                               |
