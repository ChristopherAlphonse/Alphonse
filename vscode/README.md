# Alphonse

Open the first installed agent CLI in a terminal with the alphonse skill.

- Run **Open Alphonse** from the command palette, press `⌘⌥A`, or click the button in the editor title bar
- Launches the first CLI found on your machine, in the order set by `alphonse.clis` (default: `claude`, `opencode`, `kiro`)

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `alphonse.clis` | `["claude", "opencode", "kiro"]` | CLIs in order of preference. The first one found is launched. |

## Release

Pushes to `main` publish a patch release through `.github/workflows/vscode-publish.yml` (repo root). For a manual bump:

```sh
npm run release        # patch
npm run release:minor
npm run release:major
```

Publishing uses VS Code Marketplace Trusted Publishing (`vsce publish --oidc`).
