# VS Code extension

The VS Code extension opens your agent CLI in an editor tab with the Alphonse skill loaded, in one keystroke. It’s published on the Visual Studio Marketplace as `alphonse-launcher`. This page covers why it exists, what it does, how to use and configure it, and why it’s built the way it is. The code is one 75‑line file, `vscode/extension.js`.

## Why it exists

Starting Alphonse by hand means opening a terminal in the right folder, starting the right CLI with the right model and typing the skill prompt. You do that many times a day, and it’s where people pick the wrong model or the wrong folder. The extension does all of it in one step.

## What it does

Each time you run **Open Alphonse**, the extension does four things.

1. Finds the first installed CLI, in the order set by `alphonse.clis`: `claude`, `opencode`, then `kiro` by default. It searches `PATH` plus common install folders (`~/.local/bin`, `~/.opencode/bin`, `~/.claude/local`, `/opt/homebrew/bin`, `/usr/local/bin`), because VS Code started from a dock often gets a shorter `PATH` than your shell.
2. Opens a terminal in an editor tab, not the bottom panel, in the first workspace folder.
3. Starts Claude Code with `--model opus --fallback-model sonnet --effort high` and Kiro with `--model claude-opus-5.5 --effort high`. The flags apply to that session only and nothing is saved to the CLI’s settings. OpenCode starts on its own defaults, because it needs a `provider/model` id and has no effort flag.
4. Passes “Use the alphonse skill” on the same command line, as the CLI’s first prompt.

If it finds no CLI, it shows an error and opens nothing.

## Install and use

You need Claude Code (`claude`), OpenCode (`opencode`) or Kiro (`kiro-cli`) installed, with the Alphonse skill set up for it.

1. Install **Alphonse** (`alphonse-launcher`) from the Visual Studio Marketplace. It needs VS Code 1.80 or later.
2. Open your project folder.
3. Press `⌘⌥A` on macOS or `Ctrl+Alt+A` on Windows and Linux. You can also run **Open Alphonse** from the command palette, or click its button in the editor title bar.

## Settings

| Setting         | Default                          | What it does                                                         |
| --------------- | -------------------------------- | -------------------------------------------------------------------- |
| `alphonse.clis` | `["claude", "opencode", "kiro"]` | The CLIs to try, in order of preference. The first one found starts. |

## Why it’s built this way

| Decision                                                     | Why                                                                                                                                         | Trade-off                                                             |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| The extension only launches the CLI                          | The value is in the CLI, the skill and the board. Re-implementing chat in VS Code would duplicate the board and tie Alphonse to one editor. | No inline diff review in the editor; the board is the review surface. |
| Plain JavaScript, no build step, no runtime dependencies     | Smallest possible attack and maintenance surface for a Marketplace package.                                                                 | No TypeScript type checking inside the extension itself.              |
| Terminal in an editor tab                                    | Agent sessions are long and wide; the bottom panel is too small.                                                                            | Opinionated layout.                                                   |
| Model and effort are pinned on the command line              | It avoids changing the user’s global CLI configuration.                                                                                     | The model is hard-coded; changing it needs an extension release.      |
| Published through Trusted Publishing (`vsce publish --oidc`) | No long-lived Marketplace token stored in GitHub secrets.                                                                                   | Depends on the Marketplace’s OIDC support.                            |

## Releases

The extension has its own version and release train, separate from the rest of Alphonse. `.github/workflows/vscode-publish.yml` publishes it under the publisher `christopheralphonse`. [Releases](releases.md) explains how a version is cut.
