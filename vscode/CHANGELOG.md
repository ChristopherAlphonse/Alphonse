# Changelog

## 0.3.3

- fix(sandbox): let one agent commit, and keep the rest out of your branches (#246)

## 0.3.2

- fix(extension): support Windows binary extensions in CLI checks (#240)

## 0.3.1

- fix(vscode): launch Claude on the opus alias with a sonnet fallback (#207)
- chore: change licence from MIT to BSD-2-Clause (#199)
- docs: technical handoff guide, readable in a new board Docs page (#177)

## 0.3.0

- feat(vscode): launch Claude and Kiro with claude-opus-5.5 at high effort (#169)
- test: unblock budget follows the default max rounds (#151)

## Unreleased

- feat(vscode): start Claude and Kiro with `--model claude-opus-5.5 --effort high`; OpenCode is not pinned (it needs a `provider/model` id and has no effort flag)

## 0.2.0

- feat: add tests for 'same' function and improve its handling of undefined values (#141)

## 0.1.4

- refactor(repo): split large modules into folders and move tests beside code (#95)
- Update README with VS Code marketplace link

## 0.1.3

- fix: update README for terminal usage and adjust terminal location in extension

## 0.1.2

- docs: keep READMEs to usage, move internals to docs/ (#80)
- fix(vscode): use ctrl+alt+a for Open Alphonse on Windows and Linux (#81)

## 0.1.1

- fix(vscode): link the Marketplace listing to the repo homepage and issues (#77)
- ci: automate versions and changelogs for the root package and the VS Code extension (#75)

## 0.1.0

- First Marketplace release: the Open Alphonse command, `cmd+alt+a`, the editor title button and the `alphonse.clis` setting.
