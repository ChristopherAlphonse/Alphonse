# Alphonse

VS code marketplace: https://marketplace.visualstudio.com/items?itemName=ChristopherAlphonse.alphonse-launcher

Open Kiro in an editor tab, ready to work with the [Alphonse](https://marketplace.visualstudio.com/items?itemName=ChristopherAlphonse.alphonse-launcher) skill.

## Requirements

- Kiro (`kiro-cli`) installed.
- The Alphonse skill set up for Kiro. See the [quick start](https://github.com/ChristopherAlphonse/Alphonse#quick-start).

## Use

- Run **Open Alphonse** from the command palette, press `⌘⌥A` on macOS or `Ctrl+Alt+A` on Windows and Linux, or click the button in the editor title bar.
- It opens a terminal in an editor tab (not the bottom panel) in your workspace folder and starts Kiro.
- If `kiro-cli` is not found, it says so and opens nothing.

## Model and effort

Kiro starts with `--model claude-opus-5.5 --effort high`. The flags apply to that session only and nothing is saved to Kiro's settings.

## Stop and remove

- **Stop a session:** close the terminal tab that runs Kiro. The launcher keeps no process of its own.
- **Uninstall:** remove **Alphonse** in your editor's Extensions view. This removes the extension. It does not touch Kiro, the Alphonse checkout or the Alphonse skill links; remove those with the checklist in the board's **Docs**, under Operations runbook.
