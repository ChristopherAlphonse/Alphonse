# Alphonse

VS code marketplace: https://marketplace.visualstudio.com/items?itemName=ChristopherAlphonse.alphonse-launcher

Open your agent CLI in an editor tab, ready to work with the [Alphonse](https://marketplace.visualstudio.com/items?itemName=ChristopherAlphonse.alphonse-launcher) skill.

## Requirements

- One of these CLIs installed: Claude Code (`claude`), OpenCode (`opencode`) or Kiro (`kiro-cli`).
- The Alphonse skill set up for that CLI. See the [quick start](https://github.com/ChristopherAlphonse/Alphonse#quick-start).

## Use

- Run **Open Alphonse** from the command palette, press `⌘⌥A` on macOS or `Ctrl+Alt+A` on Windows and Linux, or click the button in the editor title bar.
- It opens a terminal in an editor tab (not the bottom panel) in your workspace folder and starts the first CLI it finds, in the order set by `alphonse.clis`.
- If none is found, it says so and opens nothing.

## Model and effort

Claude Code starts with `--model opus --fallback-model sonnet --effort high`, and Kiro with `--model claude-opus-5.5 --effort high`. `opus` is Claude Code's alias for the latest Opus model, and `sonnet` takes over if Opus is unavailable. The flags apply to that session only and nothing is saved to the CLI's settings. OpenCode is not pinned: it needs a `provider/model` id and has no effort flag, so it starts with its own defaults.

## Settings

| Setting         | Default                          | Description                                                   |
| --------------- | -------------------------------- | ------------------------------------------------------------- |
| `alphonse.clis` | `["claude", "opencode", "kiro"]` | CLIs in order of preference. The first one found is launched. |

## Stop and remove

- **Stop a session:** close the terminal tab that runs the agent CLI. The launcher keeps no process of its own.
- **Uninstall:** remove **Alphonse** in your editor's Extensions view. This removes the extension and its `alphonse.clis` setting. It does not touch your agent CLI, the Alphonse checkout or the Alphonse skill links; remove those with the checklist in the board's **Docs**, under Operations runbook.
