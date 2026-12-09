# Alphonse

Open the first installed agent CLI in a terminal with the alphonse skill.

- Run **Open Alphonse** from the command palette, press `⌘⌥A`, or click the button in the editor title bar
- Launches the first CLI found on your machine, in the order set by `alphonse.clis` (default: `claude`, `opencode`, `kiro`)

## Settings

| Setting         | Default                          | Description                                                   |
| --------------- | -------------------------------- | ------------------------------------------------------------- |
| `alphonse.clis` | `["claude", "opencode", "kiro"]` | CLIs in order of preference. The first one found is launched. |

## Release

Releases are automatic, through `.github/workflows/vscode-publish.yml` at the repo root:

1. Every push to `main` that changes `vscode/` opens or updates a `chore(vscode): release vscode-vX.Y.Z` PR. The version comes from the Conventional Commits since the last `vscode-v*` tag (`feat` = minor, `fix`/`perf`/`refactor`/`revert` = patch, `!` or `BREAKING CHANGE` = major). The PR bumps `package.json` and adds the section to `CHANGELOG.md`.
2. Merging that PR publishes to the Marketplace through Trusted Publishing (`vsce publish --oidc`), tags `vscode-vX.Y.Z` and attaches the `.vsix` to a GitHub release.

Build a package locally with `bun install && bun run package`.
