# Agent sandbox

Every agent CLI that Alphonse starts, and every `checks` command the gate runs, runs inside an operating-system sandbox. The guard hook decides which tool calls an agent may make. The sandbox limits what any process can reach, including a script the agent wrote and then ran through an allowed command such as `bun test`. The guard cannot see inside such a script.

There are two runners. The default, `srt`, limits an ordinary process on your computer. The other, `sbx`, runs each agent in a virtual machine that shares only the project with your computer: see [Docker sandboxes](#docker-sandboxes). The sections before it describe `srt`.

`srt` is [Anthropic Sandbox Runtime](https://github.com/anthropics/sandbox-runtime) (npm `@anthropic-ai/sandbox-runtime`). It uses `bubblewrap` on Linux and `sandbox-exec` on macOS, and sends all network traffic through a proxy that enforces a host allow list. Alphonse calls it as an external program, the same way it calls the agent CLIs, so the engine still has no runtime npm dependencies.

## What runs inside it

| Started by                          | Code                                     | Sandbox profile |
| ----------------------------------- | ---------------------------------------- | --------------- |
| Stage passes and the probe          | `runAgent` in `src/tick/run/agent.ts`    | The harness     |
| Board chat and comment posts        | `runAgent` in `src/board/engines/run.ts` | The engine      |
| The gate's `checks` and `coverage`  | `runCheck` in `src/job/commands/gate.ts` | `checks`        |
| The project's commit and push hooks | `src/job/repo/hooks.ts`                  | `checks`        |

All of them call `sandboxCommand` in `src/job/sandbox.ts`, so claude, opencode and kiro share one code path. A command started from inside a sandbox (`SANDBOX_RUNTIME` is set, which `srt` does) is not wrapped again: `srt` cannot nest on Linux, and the outer sandbox's rules already hold.

## The rules

| What        | Allowed                                                                                                                                   | Refused                                                                                                                                                                                                                                                                                        |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Writes      | `.worktrees/`, `.planning/alphonse/`, the repository's `.git/`, the CLI's own state folder, `sandbox.allow_write`                         | The checkout itself; `.claude/`, `.opencode/`, `.kiro/`, `opencode.json(c)`; `config.json`, `sandbox/` and `hooks/` under `.planning/alphonse/`; `.git/config`, `.git/hooks`, each worktree's `config.worktree`; every branch, and the checkout's `HEAD` and index (see [Branches](#branches)) |
| Reads       | Everything else                                                                                                                           | `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/.azure`, `~/.kube`, `~/.docker`, `~/.config/gcloud`, `~/.netrc`, `~/.git-credentials`, `sandbox.deny_read`, less `sandbox.allow_read`. In a review, also the rest of the home folder (see [Reviews](#reviews))                                              |
| Network     | The CLI's own service, `registry.npmjs.org`, `sandbox.allowed_domains`                                                                    | Every other host, including the forge (see [Branches](#branches)). Local ports, unless `sandbox.allow_local_binding`                                                                                                                                                                           |
| Temp folder | `alphonse-<project hash>/<profile>` in the system temp folder, set as `TMPDIR`, `TMP`, `TEMP` and `CLAUDE_CODE_TMPDIR` inside the sandbox | The rest of the system temp folder                                                                                                                                                                                                                                                             |

Every profile gets the same four temp variables. Only Claude Code reads [`CLAUDE_CODE_TMPDIR`](https://code.claude.com/docs/en/env-vars): on macOS it uses `/tmp` without it, whatever `TMPDIR` says, and its Bash tool then fails in the sandbox. OpenCode and Kiro ignore it.

The temp folder is outside the project because `srt` refuses writes to `.git/hooks` anywhere under the folder a command starts in. In a temp folder inside the project, `git init` stopped halfway, and the next `git commit` walked up and committed to the project's own repository. `GIT_CEILING_DIRECTORIES` names the temp folder too, so git never leaves it, even when `git init` fails.

### Branches

Only one agent can commit: the optional `commit-push` stage, and only to its own job's branch. The sandbox enforces it, so a test or script an agent starts is held to it too.

| What runs                                                                   | Branches it can write | Forge (the host of `origin`, and `api.github.com` for GitHub) |
| --------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------- |
| Every other stage, the checks, the commit hooks and board chat              | None                  | No                                                            |
| The `pre-push` hook, and the run that posts comments, both after your click | None                  | Yes                                                           |
| The `commit-push` stage                                                     | Its job's own branch  | Yes                                                           |

An agent can still stage files in its worktree. If your checks need the forge, for example to install a package from a Git URL, add its host to `sandbox.allowed_domains`. That also lets every agent reach it.

Two limits:

- On Linux only the refused git files that exist when the pass starts are protected.
- A Docker sandbox shares `.git/refs` and its network rules with every pass, so there the loop's comparison of all branches before and after each pass is what catches a change: see [The loop](tick-loop.md).

The refused writes are the files that would run code later, outside the sandbox: the policy files that configure the guard, the git hooks and `core.hooksPath` that Alphonse sets per worktree (`releaseHooks` in `src/job/repo/repo.ts`), and the sandbox settings themselves. `srt` also refuses writes to shell startup files, `.gitconfig`, `.mcp.json`, `.vscode`, `.idea`, `.claude/commands` and `.claude/agents` on its own (`DANGEROUS_FILES` in `srt`'s `src/sandbox/sandbox-utils.ts`). Each path is written as a literal entry, so it holds even before it exists.

`allow_local_binding` stays off by default. On macOS it also lets the sandbox connect to any local port, which includes the board's own API ([`srt` configuration](https://github.com/anthropics/sandbox-runtime#other-configuration)). On Linux the sandbox has its own network namespace: a test may open a local port inside it, and services on the host's loopback stay out of reach.

## Reviews

A review runs code from a branch you may not trust, so a review job gets a tighter sandbox: the home folder cannot be read, apart from the paths below. `src/job/sandbox.ts` holds the lists, and `sandbox.confine_reviews: false` turns this off.

| Still readable           | Paths                                                                                                                                                                                                                      |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The project and Alphonse | The project root, the job's repository, the Alphonse checkout                                                                                                                                                              |
| Claude Code              | `~/.claude`, `~/.claude.json`, `~/.local/share/claude`, `~/Library/Keychains`                                                                                                                                              |
| OpenCode                 | `~/.config/opencode`, `~/.local/share/opencode`, `~/.local/state/opencode`, `~/.cache/opencode`, `~/.opencode`                                                                                                             |
| Git and toolchains       | `~/.gitconfig`, `~/.config/git/config` and `ignore`, the files those configs include, `~/.local/bin`, `~/.bun`, `~/.nvm`, `~/.volta`, `~/.deno`, `~/.asdf`, `~/.local/share/mise`, `~/.pyenv`, `~/.cargo/bin`, `~/.rustup` |

**Kiro is not covered.** Alphonse has not found where Kiro keeps its sign-in database, so hiding the home folder could sign Kiro out. A Kiro review keeps the ordinary read rules above.

Git stops with an error when it cannot read an included config file, even one whose `includeIf` condition does not match. So a review can read those files too, and a token kept in one of them is visible to it. Keep tokens in a credential helper, or name the file in `sandbox.deny_read`: git then fails in reviews.

On Linux, a file or folder added at the top of the project while a review pass runs is not visible to that pass, and a write next to those top-level entries goes to a temporary folder and is lost when the pass ends.

If a review needs another folder in your home, such as a package cache, add it to `sandbox.allow_read`. The credential stores and `sandbox.deny_read` stay unreadable inside a readable folder.

## What each CLI needs

| CLI      | Hosts                                                                                                                      | Writes outside the project                                                                 | Command change             | Source                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| claude   | `api.anthropic.com`                                                                                                        | `~/.claude/projects`                                                                       | None                       | Host: Anthropic's [devcontainer firewall](https://github.com/anthropics/claude-code/blob/main/.devcontainer/init-firewall.sh). Writes: a `-p` pass, and a `--resume` of it, ran under `srt` with only these writes allowed (Claude Code 2.1.353).                                                                                                                                                                    |
| opencode | `opencode.ai`, `*.opencode.ai`, `models.dev`                                                                               | `~/.local/share/opencode`                                                                  | `run` gains `--standalone` | [`opencode run --standalone`](https://opencode.ai/docs/cli/commands/) runs a private server instead of the background service, which would otherwise do the work outside the sandbox. The hosts and folder are those an `opencode run --standalone` pass (OpenCode 2.6.6, its default model) needed under `srt`; the database lives in that folder per [Troubleshooting](https://opencode.ai/docs/troubleshooting/). |
| kiro     | The CLI and core hosts of [Firewalls, proxies, and data perimeters](https://kiro.dev/docs/privacy-and-security/firewalls/) | `~/.kiro`, less `agents`, `hooks`, `settings`, `skills`, `steering`, `workflows`, `powers` | None                       | Hosts: the Kiro page. Sessions: `~/.kiro` per [Session management](https://kiro.dev/docs/cli/chat/session-management/). The read-only folders are the ones Kiro's own [local command sandbox](https://kiro.dev/docs/sandbox/) protects, plus `settings`, which holds `permissions.yaml`. Not run here: the Kiro CLI download host was not reachable from the environment this was built in.                          |

An OpenCode user whose model provider is not OpenCode's own adds the provider's API host to `sandbox.allowed_domains`. A Claude Code user on Amazon Bedrock or Google Vertex adds that endpoint the same way.

## Proving it on a machine

`tick doctor` checks that `srt` is on `PATH` (and, on Linux, `bwrap`, `socat` and `rg`), then runs one sandboxed command that writes the profile's temp folder, which must work, and the checkout, which must not. `src/job/test/sandbox.test.ts` runs a real pass and a real check the same way when `srt` is installed: a write to the checkout, a policy file, a git hook or the job hook folder, a read of a denied secret, and a write to the shared temp folder all fail, while the worktree and the private temp folder stay writable.

## Docker sandboxes

With `sandbox.runner` set to `sbx`, the temp folder is `.planning/alphonse/tmp/<profile>`, and everything in [What runs inside it](#what-runs-inside-it) runs in [Docker Sandboxes](https://docs.docker.com/ai/sandboxes/) instead. Each sandbox is a virtual machine with its own kernel. `sbx` needs an Apple silicon Mac with macOS 14 or later, or Ubuntu 24.04 or later with hardware virtualization, and a free Docker account.

Set it up once per project, from the project root:

```bash
brew trust docker/tap && brew install docker/tap/sbx && sbx login
bin/tick sandbox claude
```

When `sbx login` asks for a network policy, choose Locked Down: Alphonse adds the hosts each sandbox needs. `tick sandbox` then:

1. Makes two sandboxes, one for the agent CLI and one for the checks, and installs Bun in each from the npm registry.
2. Tries, from inside each one and also as its root user, to write your checkout, the git config and hooks and Alphonse's own files, to see your home folder, to use your SSH agent and to reach a website that is not on the list.
3. Sets `sandbox.runner` to `sbx`, but only if every one of those attempts failed.
4. Prints the command to sign the agent in. The sandbox cannot see the sign-in on your computer, so this is a separate one.

Run it again after changing `sandbox` settings or when Alphonse says a job's repository is not shared. A sandbox whose shared folders are unchanged is kept, with its sign-in. `tick doctor` repeats the attempts in step 2.

| What        | In the sandbox                                                                                                                                           |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Writable    | `.worktrees/`, `.planning/alphonse/`, `objects/`, `refs/`, `logs/` and `worktrees/` in `.git/`, `sandbox.allow_write`                                    |
| Read-only   | The rest of the checkout and of `.git/`; `config.json`, `sandbox/` and `hooks/` under `.planning/alphonse/`; the Alphonse checkout; `sandbox.allow_read` |
| Not visible | Everything else on the computer, including your home folder, SSH keys and SSH agent                                                                      |
| Network     | The same host list as `srt`, on top of your global `sbx policy`                                                                                          |

- **It never falls back.** If `sbx` or the sandbox is missing, the pass is refused; it does not run on your computer.
- **Each pass ends by stopping its sandbox**, so nothing an agent started keeps running. The next pass starts it again.
- **Checks run on Linux.** Packages with native parts must be installed inside the sandbox, not copied from your Mac. A toolchain other than Bun, Git and Python must be installed there with `sbx exec`.
- **`sandbox.deny_read` cannot hide a file inside the project**, because the whole checkout is shared. `tick sandbox` refuses to start if you list one. Keep secrets out of the checkout.
- **Tested so far:** Alphonse's tests run it against a stand-in that accepts the flags in [Docker's command reference](https://docs.docker.com/reference/cli/sbx/). It has not yet been run with `sbx` itself.

## What still runs on your computer

Alphonse's own commands, the board, and the Git and forge commands they start run outside either sandbox, on files an agent can write. `src/lib/host-git.ts` and `src/lib/plain-file.ts` keep those files from starting a program or redirecting a write:

- Git runs no hooks and no file monitor, uses the project's own repository whatever a worktree's `.git` link says, and refuses a worktree whose link or config was changed. The job is then parked for you.
- `git add` refuses a nested repository whose config or hooks could start a program.
- A project's commit and push hooks run in the `checks` sandbox first. The commit and push then run without them.
- Writes to the job state fail if the file was replaced with a symbolic link.

Two things are not covered:

- **The agent session you start yourself**, including the one the VS Code extension opens. Only the passes Alphonse starts are sandboxed. To cover that session too, start it with `sbx run`.
- **Commands you run in `.worktrees/`.** Running a job's code, or plain `git` there, runs what the agent wrote with your permissions. An editor that opens the folder may run `git` in it by itself.

## Ubuntu blocks the sandbox

Ubuntu 24.04 and later restrict the user namespaces `bubblewrap` needs ([`srt` README](https://github.com/anthropics/sandbox-runtime)). If `tick doctor` says the sandbox cannot start and `sysctl kernel.apparmor_restrict_unprivileged_userns` returns `1`, allow them for `/usr/bin/bwrap` only, with the profile from [Claude Code's sandbox troubleshooting](https://code.claude.com/docs/en/sandbox-troubleshooting):

```bash
sudo tee /etc/apparmor.d/bwrap > /dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>

profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
  include if exists <local/bwrap>
}
EOF
sudo systemctl reload apparmor
```

Then run `tick doctor` again. The restriction stays on for every program that does not start through `bwrap`. To undo it, run `sudo apparmor_parser -R /etc/apparmor.d/bwrap` and delete that file.

Alphonse has not tested this profile with `srt`. If the sandbox still cannot start, use a virtual machine or a container that allows user namespaces, rather than turning the restriction off for the whole machine.

## Known limits

- `git push -u` from inside the sandbox pushes, but cannot record the upstream, because `.git/config` is read-only. Git prints `could not write config file` and still exits 0.
- An `ssh` remote cannot push from inside the sandbox: `~/.ssh` is unreadable and only HTTP and SOCKS traffic leaves through the proxy. Use an `https` remote with your forge CLI's credential helper.
- Alphonse has not found where Kiro keeps its sign-in database, so it may lie outside `~/.kiro`. If the probe fails on Kiro with the sandbox on and Kiro reports a folder it cannot write, add that folder to `sandbox.allow_write`.
- OpenCode 2.5.1 on macOS fails in the sandbox with `Standalone server exited before reporting readiness`: its private server needs a local port. `sandbox.allow_local_binding` lets it start, with the exposure described under [The rules](#the-rules), but its `write` tool then still refused the job folder in our runs.
- Outside reviews, reads stay open by default apart from the credential stores above. A read-only secret elsewhere in your home folder needs `sandbox.deny_read`.
