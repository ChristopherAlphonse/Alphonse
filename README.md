<p align="center">
  <a href="https://github.com/ChristopherAlphonse/Alphonse">
    <picture>
      <source srcset="vscode/icons/dark.svg" media="(prefers-color-scheme: dark)">
      <img src="vscode/icons/light.svg" alt="Alphonse logo" width="120">
    </picture>
  </a>
</p>

<h1 align="center">Alphonse</h1>

<p align="center">
  Agent skills and a local board for getting software work done with AI coding agents.
</p>

<p align="center">
  <a href="LICENCE"><img alt="Licence: MIT" src="https://img.shields.io/badge/licence-MIT-blue?style=flat-square"></a>
  <a href="https://github.com/ChristopherAlphonse/Alphonse/releases"><img alt="Version" src="https://img.shields.io/github/v/release/ChristopherAlphonse/Alphonse?style=flat-square"></a>
</p>

Agents do the work. You approve the steps that matter.

# Before you start

- Bun 1.4.5 or later, on macOS, Linux or WSL. On native Windows, only the browser tool and the VS Code launcher work.
- One agent CLI: Claude Code (`claude`), OpenCode (`opencode`) or Kiro (`kiro-cli`), signed in. Alphonse needs no API key of its own.
- git, in a repository with at least one commit.

# Add-ons

Both are optional.

- **VS Code extension** (`vscode/`): **Open Alphonse** (`⌘⌥A`, or `Ctrl+Alt+A` on Windows and Linux) starts your agent CLI with the Alphonse skill. See [vscode/README.md](vscode/README.md).
- **Browser skill** (`browser/`): lets agents use your own signed-in Chrome. See [browser/README.md](browser/README.md).

# Installation

```bash
git clone https://github.com/ChristopherAlphonse/Alphonse.git ~/.alphonse

# Pick one skills folder
# dest=~/.claude/skills          # Claude Code
dest=~/.config/opencode/skills   # OpenCode
# dest=~/.kiro/skills            # Kiro

mkdir -p "$dest"
ln -s ~/.alphonse "$dest/alphonse"
ln -s ~/.alphonse/browser "$dest/browser"
```

> [!TIP]
> Link both skills with the names `alphonse` and `browser`. The agents find them by those names.

# Quick start

Open your project in your agent CLI and ask for Alphonse.

| CLI         | Ask                   |
| ----------- | --------------------- |
| Claude Code | `/alphonse <request>` |
| Kiro        | `/alphonse <request>` |
| OpenCode    | `@alphonse <request>` |

The reply starts with a link to your board and a `stop it:` command. Open the link in a browser. The first call sets the project up; there is nothing else to install. Click **Docs** in the board to read the full guide.

To set the checks that must pass before review, edit `.planning/alphonse/config.json`. Add `.planning/` and `.worktrees/` to your project's `.gitignore`.

# What setup writes

Setup links the Alphonse skills in your CLI's skills folder, links `alphonse-stop` into `~/.local/bin`, and, for zsh, adds one `PATH` line to `~/.zshenv`. Set `"shell_alias": false` in `config.json` to stop the shell changes.

In your project, Alphonse writes `.planning/`, `.planning/alphonse-board/`, `.worktrees/`, generated policy and hook files for your agent CLI (`.claude/`, `.opencode/`, `.kiro/`, `opencode.jsonc`), and entries in `.git/info/exclude`. An existing Claude settings file is merged and backed up once as `.claude/settings.local.json.alphonse-backup`.

# Your data

Everything runs on your machine. The board listens on `127.0.0.1` only, and Alphonse has no telemetry. Prompts and the files an agent reads go to the model provider of the agent CLI you choose. Pushing, opening a PR or MR, posting comments and the browser tool contact the outside only when you or an agent use them.

# Stopping and removing

`alphonse-stop`, run in your project folder, stops that project's board and loop. The board and loop also stop by themselves shortly after the agent session that started them ends.

There is no uninstall script. To remove Alphonse, delete the `~/.alphonse` checkout, the `alphonse` and `browser` skill links, `~/.local/bin/alphonse-stop`, the `PATH` line in `~/.zshenv`, `~/.cache/browse`, and in each project `.planning/`, `.planning/alphonse-board/`, `.worktrees/` and the generated files above. The board's **Docs**, under Operations runbook, has the full checklist.

# Modes

| Mode               | Ask                                | What you get                                                             |
| ------------------ | ---------------------------------- | ------------------------------------------------------------------------ |
| Build (Feature)    | `<feature idea>`                   | The idea taken to a reviewed, committed local branch, with a PR body.    |
| Code review        | `review <branch>` or `review A..B` | Verified findings and comments ready to paste. Read-only.                |
| Prove (Acceptance) | `prove <what to check>`            | The finished work run for real, and Pass or Fail in `uat.md`. Read-only. |

A review can also answer a question about the project, with no branch, such as "how good is the contrast of our themes?".

A review never writes code and never posts unless you say so. Alphonse Bot can also start a job from the board's chat.

# What agents can do

Agents handle the work from start to finish: creating, advancing, and editing jobs, committing and pushing changes, and opening pull requests.

**You stay in control of the decisions:**

- Approving specs on the board.
- Unblocking parked jobs.
- Posting review comments. Nothing is posted without your approval.
- Merging pull requests.

# Licence

MIT. See [LICENCE](LICENCE).
