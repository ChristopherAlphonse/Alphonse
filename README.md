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
  <a href="LICENCE"><img alt="Licence: BSD-2-Clause" src="https://img.shields.io/badge/licence-BSD--2--Clause-blue?style=flat-square"></a>
  <a href="https://github.com/ChristopherAlphonse/Alphonse/releases"><img alt="Version" src="https://img.shields.io/github/v/release/ChristopherAlphonse/Alphonse?style=flat-square"></a>
</p>

Agents do the work. You approve the steps that matter.

<p align="center">
  <img src="docs/images/board.png" alt="The Alphonse board: a feature pipeline from Shape to Ready, with the boards sidebar open" width="900">
</p>

<p align="center">
  <img src="docs/images/job-panel.png" alt="The side panel open on a job, showing its note, skills and stage note" width="900">
</p>
<p align="center"><sub>Click a job to open its panel: its note, files, skills and a stage note for the next agent.</sub></p>

<p align="center">
  <img src="docs/images/docs-chat.png" alt="The Docs page open on a guide, with a question typed into the Alphonse Bot chat box" width="900">
</p>
<p align="center"><sub>Read the docs inside the board and ask Alphonse Bot about the page you have open.</sub></p>

<p align="center">
  <img src="docs/images/sessions-audit-log.png" alt="The Sessions drawer showing the audit log of who moved what" width="900">
</p>
<p align="center"><sub>The Sessions drawer keeps the audit log of every move.</sub></p>

# Before you start

- Bun 1.4.5 or later.
- One agent CLI: Claude Code (`claude`), OpenCode (`opencode`) or Kiro (`kiro-cli`).
- The agent sandbox: `bun add -g @anthropic-ai/sandbox-runtime`. On Linux, also install `bubblewrap`, `socat` and `ripgrep`. Ubuntu 24.04 and later also block the user namespaces it needs: run `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`, and if `/etc/apparmor.d/bwrap-userns-restrict` exists, `sudo apparmor_parser -R /etc/apparmor.d/bwrap-userns-restrict`. Both loosen a system-wide protection and last until the next restart.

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

The reply starts with a link to your board. Open the link in a browser. The first call sets the project up; there is nothing else to install.

Agents and checks run in a sandbox: they can write only the job's worktree and job files, cannot read your SSH, cloud or GPG keys, and reach only your agent's service, your git host and the npm registry. To allow another host or folder, add it under `"sandbox"` in `.planning/alphonse/config.json`, for example `"sandbox": { "allowed_domains": ["pypi.org"] }`. `bin/tick doctor` shows whether the sandbox works on your machine.

To set the checks that must pass before review, edit `.planning/alphonse/config.json`. Add `.planning/` and `.worktrees/` to your project's `.gitignore`.

To give a stage your project's own rules, list your skills by name under `"stage_skills"` in the same file, for example `"stage_skills": { "build": ["api-rules"] }`. Alphonse finds them in `.claude/skills`, `.opencode/skills` or `.kiro/skills`, whichever agent you use. Then run `bin/tick install <harness>`.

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

BSD-2-Clause. See [LICENCE](LICENCE).
