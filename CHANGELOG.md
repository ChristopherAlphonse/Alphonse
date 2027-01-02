# Changelog

## 1.54.4

- fix(dashboard): stop panel overflow, fix complex tables and tighten the board (#248)
- fix(deps): patch js-yaml and node-forge, and audit dependencies daily (#249)

## 1.54.3

- fix(sandbox): let one agent commit, and keep the rest out of your branches (#246)
- init
- fix(compat): enhance Windows compatibility with prompt refusal checks and improve path handling
- fix(cli): update `alphonse-stop` command for Windows compatibility and enhance process termination logic
- fix(docs): update risk descriptions for Windows process control and clarify key risks
- fix(compat): enhance Windows process handling and add procTable support
- fix(lock): enhance cross-platform file locking support with Windows compatibility

## 1.54.2

- fix(extension): support Windows binary extensions in CLI checks (#240)
- Agent context audit (#239)

## 1.54.1

- fix(opencode): migrate to v2 config and json output (#237)

## 1.54.0

- feat(audit): cover the whole OWASP Top 10 2025 and enforce it in the report (#235)

## 1.53.0

- test(guard): close the quote that stopped the bin tests
- feat: implement folder read approval and update rules for git commands (#234)
- feat(audit): settle every open item before an audit finishes (#232)

## 1.52.0

- chore(deps): bump @types/bun from 1.4.5 to 1.5.0 (#228)
- chore(deps): bump oxlint from 1.98.0 to 1.99.0 (#226)
- chore(deps): bump oxfmt from 0.83.0 to 0.84.0 (#227)
- chore(deps): bump knip from 6.56.0 to 6.58.0 (#229)
- chore(deps): bump actions/cache from 4.2.3 to 6.1.0 in the actions group (#225)
- feat: read worktree git with git -C and guard check configs (#224)
- Feat/security audit board (#230)

## 1.51.0

- fix(security): clear code scanning alerts 29 and 30 (#223)
- feat: add Bun version check and update CI pipeline (#221)
- feat(jobs): implement caching for job reads and add tests (#220)
- perf(tick): write each Claude pass's prompt cache for five minutes (#219)

## 1.50.0

- feat(pipeline): skip polish when the change has nothing to clean (#218)
- feat(pipeline): repair a failed gate with only the failure and the diff (#217)
- feat(sandbox): run agents and checks in Docker sandboxes (#215)

## 1.49.0

- fix(policy): tell agents the shell rules up front and end false blocks (#212)
- feat: run loop passes as their stage agent and total each job cost (#213)

## 1.48.2

- fix: hold stalled jobs under Needs you and drop changes.diff (#210)

## 1.48.1

- fix(vscode): launch Claude on the opus alias with a sonnet fallback (#207)

## 1.48.0

- feat: add project skills, a silenced-check gate and OpenCode limits (#206)
- fix(dashboard): polish board UI from a full click-through (#205)
- fix: update @anthropic-ai/sandbox-runtime dependency version and add CLAUDE_CODE_TMPDIR to environment variables
- feat: add @anthropic-ai/sandbox-runtime as a dependency

## 1.47.0

- feat: close the open guard, sandbox and audit gaps (#202)
- chore(deps): bump typescript from 7.0.2 to 7.1.2 (#198)
- chore(deps): bump oxfmt from 0.81.0 to 0.83.0 (#195)

## 1.46.0

- chore(deps): bump @types/react from 19.3.3 to 19.3.4 (#197)
- chore(deps): bump tsrs from 7.1.0-rc.1 to 7.1.0 (#196)
- chore(deps): bump oxlint from 1.97.0 to 1.98.0 (#194)
- chore(deps): bump the actions group with 2 updates (#193)
- chore: remove private name guards and add design principles (#200)
- feat: agent sandbox, prompt evals, CLI contract test and board diff view (#192)
- chore: change licence from MIT to BSD-2-Clause (#199)

## 1.45.3

- fix(board): keep the dev board running and cut its polling cost (#189)

## 1.45.2

- Feat/browse stop (#188)
- fix(board): enforce the Kiro chat trust list, with browser bridge and MCP docs (#186)
- docs(readme): add board screenshot (#185)
- docs: restore README to its state before the handoff guide edits (#184)
- chore(policy): allow bun bin/board stop for Claude, Kiro and OpenCode (#183)

## 1.45.1

- refactor: simplify JSON parsing in hooks for improved readability

## 1.45.0

- feat(markdown): implement httpUrl function to validate and canonicalize HTTP/HTTPS links test(markdown): add tests for httpUrl function to ensure correct behavior fix(mermaid-frame): enhance security by disallowing certain SVG attributes and declarations

## 1.44.0

- docs: technical handoff guide, readable in a new board Docs page (#177)
- feat(browser): mark what changed on a page and walk the user through a task (#179)
- fix: run CI on every pull request, treat zombies as dead, correct drifting docs (#178)
- docs: update TSDoc guidelines to enhance clarity and usefulness for exported functions
- fix: trust read_file for kiro stages so they can read skills outside the workspace

## 1.43.1

- fix: block work-specific names in commit identity, messages and pushed history (#175)
- fix: refine comment guidelines and update polish job description for clarity

## 1.43.0

- fix: polish removes ticket-number and history comments, code-quality rules for all stages (#172)
- feat(vscode): launch Claude and Kiro with claude-opus-5.5 at high effort (#169)

## 1.42.1

- fix: show only the current session's audit and loop lines (#167)
- fix: show audit times in the viewer's local time (#166)
- allow git rm named paths (#165)
- docs: repeat-failure fixes go through the Alphonse pipeline (#164)

## 1.42.0

- feat(tests): add test for claude deny rules to ensure only Edit paths are used

## 1.41.0

- feat(runs): record compactions and their tool mix; route wide searches to a read-only explore agent (#162)
- feat(guard): keep each job out of another job's worktree and branch (#157)
- perf(tick): put the job's own details last so stage prompts share a cacheable prefix (#160)
- feat(spec): state the whole end state in Done means and check it at review (#158)
- feat(job): open a fix job when the same harness failure repeats (#156)
- feat(gate): fail a job that deletes, rewrites or skips an existing test (#155)
- docs: fix typo in AGENTS.md header
- docs: enhance guidelines on addressing repeated failures in AGENTS.md

## 1.40.0

- feat(tick): add tick doctor for kiro (#153)
- feat(tick): add tick doctor with kiro login, --v3 and memory checks

## 1.39.1

- fix(setup): detect a .NET solution before pytest when choosing gate checks (#152)
- fix: remove outdated commands and settings section from README
- fix: update terminology from "Audit" to "Code review" across documentation and codebase
- fix: remove leaveEditorIfOpen function and adjust sidebar toggle behavior
- fix: update boardbar visibility in editing state and adjust editor position
- fix: adjust positioning and styling of tabs for improved layout and transitions
- test: unblock budget follows the default max rounds (#151)
- fix(review): name every reviewer file in the review hint and handle investigate jobs (#150)
- fix: the ship stage never commits, the Commit locally click does (#149)
- fix: update default concurrency and max rounds in configuration
- fix: switch the checkout to the job branch when a build job reaches ready (#147)

## 1.39.0

- feat(dashboard): show last commit message and 12-hour date on update button

## 1.38.0

- feat: add tests for 'same' function and improve its handling of undefined values (#141)

## 1.37.0

- feat(browser): handoffs that survive sign-in, exact clicks, a readable log, fewer round trips (#138)

## 1.36.0

- feat(browser): allow guarded file uploads and drop code comments (#135)

## 1.35.1

- fix(browser): spend the pairing code once and bound the handshake in time (#132)

## 1.35.0

- feat(dashboard): spacing scale, board bar filters and archive finished jobs (#130)
- docs(repo): open a PR per pushed branch and report repo state (#129)

## 1.34.1

- fix(tick): apply compact_at to kiro through an adapter per harness (#127)
- chore(repo): add knip and remove the dead code it finds (#126)
- chore: add knip configuration and update package.json

## 1.34.0

- feat(dashboard): TypeScript-only dashboard with @/ imports and React (#120)
- chore(deps): bump oxlint from 1.96.0 to 1.97.0 (#122)
- chore(deps): bump the actions group with 2 updates (#121)

## 1.33.0

- feat(job): report stage outcomes in job.json instead of status files (#106)
- feat(stage-prompt): enhance stage prompts to allow PR/MR for specific stages and clarify git command usage
- fix(styles): update box-shadow color for lit nodes and jobchip icons
- fix(dashboard): hide comment button with its editor
- chore(autosave): update 3 files across 2 areas
- chore(autosave): update board files
- chore(autosave): update 6 files across 3 areas
- chore(autosave): update 3 files across 3 areas
- docs(autosave): update docs harnesses
- chore(autosave): update 2 files across 2 areas
- chore(autosave): update 8 files across 5 areas
- chore(autosave): update board files
- chore(autosave): update 3 files across 2 areas
- chore(autosave): update 2 files across 2 areas
- chore(autosave): update 28 files across 16 areas

## 1.32.0

- feat: add support for 'oxlint' command in policy files and enhance file generation notices

## 1.31.0

- refactor: improve clarity in SKILL.md and update git command handling in guard scripts
- feat: add check for browser name in SKILL.md during installation
- feat: implement probeCli function for skill version checking and add tests
- refactor: update AGENTS.md for clarity and structure
- feat: enhance policy rules to include additional directories for skills
- fix: update loop authorization instructions for clarity

## 1.30.3

- fix(security): address code scanning alerts (#99)

## 1.30.2

- refactor(repo): split large modules into folders and move tests beside code (#95)

## 1.30.1

- fix: update manifest key and lockfile dependencies to specific versions
- Update README with VS Code marketplace link
- Update README.md

## 1.30.0

- feat: update README.md with new logo and improved structure

## 1.29.0

- fix(ci): handle missing browser/CHANGELOG.md on first browser release
- fix(browser): remove key from manifest.json
- feat(ci): add independent browser extension release workflow
- Feat/browser upgrade (#90)

## 1.28.0

- feat(guard): add 'shell' to SHELL_TOOLS and refactor AlphonseGuard to use async setup
- feat(skills): add descriptions to various skills for clarity and context

## 1.27.0

- fix: restore comment explaining model names suggestion for installed CLI
- feat(engines): add support for dynamic model listing from kiro-cli
- fix: clarify posting comments and reporting guidelines in documentation
- feat(job): add board-only post-comments action (#87)

## 1.26.3

- fix: update README for terminal usage and adjust terminal location in extension
- ci: close a stale release PR when nothing is left to release (#84)

## 1.26.2

- fix(vscode): link the Marketplace listing to the repo homepage and issues (#77)

## 1.26.1

- ci(deps): let Dependabot update vscode/ with bun (#76)
- ci: automate versions and changelogs for the root package and the VS Code extension (#75)
- fix(vscode): publish under the christopheralphonse publisher (#73)
