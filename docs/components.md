# Component deep dives

This page describes each part of the codebase in turn: what it is responsible for, its key modules, and the design choices that matter when you change it. It covers the job engine, tick loop, board, harness adapters, guard, stage definitions, browser skill, VS Code extension and supporting scripts.

## Job engine (`bin/job`, `src/job/`)

**Role.** The only writer of job state. Every other actor (agents, the board, the loop) goes through its commands.

**Key modules.**

| Module                                   | Responsibility                                                                                                   |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `state.ts`                               | Paths, the `Job` type and validator, atomic save (temp file and `rename`), the `isHuman` flag, the audit helper. |
| `logic/justify*.ts`                      | Per-stage evidence rules: which file and status line make a move legal.                                          |
| `logic/workflow.ts`                      | Legal transitions per workflow and route.                                                                        |
| `logic/integrity.ts`, `logic/enforce.ts` | Rebuild state from `audit.log`, compare it with `job.json`, park on mismatch.                                    |
| `logic/oracle.ts`                        | Detect deleted, weakened or skipped tests.                                                                       |
| `logic/repeats.ts`                       | When one harness failure repeats, open a `fix-<sha256-prefix>` job.                                              |
| `commands/gate.ts`                       | Run checks, write `round-N/checks.md` with `GATE`, `TREE` and `REASON`.                                          |
| `commands/approve.ts`, `ship.ts`         | Human-only approval and commit.                                                                                  |
| `repo/repo.ts`                           | Worktrees, the tree fingerprint, protected-path hits.                                                            |
| `repo/open-pr.ts`                        | Push the branch (never forced) and open or update a PR/MR with `gh` or `glab`.                                   |
| `pipeline/`                              | Per-project stage order, custom stages, propose and apply.                                                       |
| `runs.ts`, `sessions.ts`                 | Normalize the three CLIs’ event streams; SQLite session index.                                                   |

**Atomicity and concurrency.** `saveJob` writes a temp file and renames it, so a crash never leaves half a `job.json`. Commands that change state run under an exclusive `flock` on `.planning/alphonse/job.lock`, called through `bun:ffi` into libc (`src/lib/lock.ts`). The lock is re-entrant within one process, so nested calls do not deadlock.

**The gate** (`src/job/commands/gate.ts`):

1. Fails immediately if the change touches a protected path. The floor list is always on (`src/lib/config.ts` `PROTECTED_FLOOR`): CI configs, `CODEOWNERS`, `.env*`, git hooks, `.npmrc`, `.gitmodules`, `.gitattributes` and Alphonse’s own state.
2. Runs each named check with `/bin/sh -c` in the job’s worktree, with `ALPHONSE_HUMAN_KEY` removed from the environment and a timeout (default 30 minutes).
3. Adds `tests-touched` (source changed but no test changed fails, unless the build stage gave a reason), `tests-kept` (the oracle check) and optional `coverage`.
4. Computes the **tree fingerprint**: `git read-tree HEAD`, `git add -A` and `git write-tree` into a scratch index, so the user’s real index is never touched (`fingerprint` in `repo.ts`). A later commit must match this tree.
5. Writes `GATE: PASS|FAIL`, `TREE: <sha>` and `REASON:`, appends failures to `lessons.md` for the next round, and audits the result.

## Tick loop (`bin/tick`, `src/tick/`)

**Role.** Installs the per-harness policy, then drives stages unattended. [The tick loop](tick-loop.md) covers each tick, the CLI probe, timeouts and every command in detail.

- `tick setup|install|check|print|doctor`: writes the harness files ([Harness adapters and policy](#harness-adapters-and-policy-srctick-policy)). Files it writes carry a stamp (`alphonse-gen v1 sha256:<digest>`, `src/tick/files/stamp.ts`). A file of the same name that Alphonse did not write is backed up as `<file>.alphonse-backup` before it is replaced. Generated files are added to `.git/info/exclude` so `git status` stays clean.
- `tick loop <harness>`: the unattended driver ([How a stage pass works](architecture.md#how-a-stage-pass-works)). It refuses a harness that differs from `config.json` and never reads `PATH` to choose one.
- **Compaction** (`src/tick/run/compaction.ts`): `compact_at` (default 50%) reaches Claude Code through `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` and Kiro through `.kiro/settings/cli.json`. OpenCode is not applied, because its setting takes tokens, not a percentage.
- **Login guard**: if a harness refused its login, an `auth-<harness>.block` file stops further passes until the user signs in.

## Board server and dashboard (`src/board/`, `dashboard/`)

**Server.** `Bun.serve` on `127.0.0.1`, trying ports 8766 to 8776 (`src/board/process/lifecycle.ts`). It serves the dashboard page, `/api/*` JSON, and two committed bundles. It rebuilds the bundle on request only in a checkout that has `node_modules/react`.

**Human actions.** `POST` routes run their action inside `asHuman(...)`, which flips a process-local boolean for the duration of the call (`src/job/state.ts`). No CLI process can set it, so the board process is the only place a human action can originate.

**Authentication** (detail in [Authentication and authorization](security.md#authentication-and-authorization)): a one-time sign-in code in the link, exchanged for an `HttpOnly; SameSite=Strict` session cookie scoped to the port. Every `POST` also needs a loopback `Host` header and a custom `x-alphonse: 1` header.

**Dashboard.** React 19 views for the board canvas, side panel, chat, file editor, a Docs page that renders `docs/` (including this guide) with Alphonse Bot answering questions about the open page, and the Sessions, Worktrees and Sync popovers. The file editor is an uncontrolled textarea, so polling never moves the caret. Live reload works by polling every 2 seconds and comparing the bundle’s `source-hash` stamp. Bun’s own HMR is deliberately not used, because its routes bypass the board’s host and session checks (`docs/dashboard.md`).

**Agent engines** (`src/board/engines/`): drivers for the three CLIs, used by the chat (`ask.ts`), comment posting (`post.ts`) and PR opening (`open-pr.ts`). Comment posting runs Kiro with a narrow tool allowlist (`execute_bash`, `fs_read`, and three GitLab MCP tools), and its prompt forbids approving, merging, pushing or editing.

## Harness adapters and policy (`src/tick/`, `policy/`)

One policy per harness, in that harness’s own format: `policy/claude.json`, `policy/opencode.policy.jsonc` and `policy/kiro.json`. The Claude policy has 27 deny, 60 ask and 260 allow rules.

| Harness  | Pass command                                                                                       | Files `tick setup` writes                                                                                            |
| -------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| claude   | `claude -p <prompt> --output-format stream-json --verbose`                                         | `.claude/settings.local.json` (merged, with a backup), guard hook, status hook, `.claude/agents/alphonse-<stage>.md` |
| opencode | `opencode run --format json <prompt>`                                                              | `opencode.jsonc`, guard files, `.opencode/plugins/alphonse-guard.js`                                                 |
| kiro     | `kiro-cli chat --v3 --output-format stream-json --trust-tools=read_file --agent alphonse <prompt>` | `.kiro/agents/*.json` with inline hooks and per-stage write scopes, guard files                                      |

**Per-stage restrictions** (`src/tick/files/agents.ts`):

- Stage agents lose subagents, web fetch and web search. OpenCode drops `task`, `webfetch`, `websearch` and `codesearch`, and Kiro stages lose `subagent`. Only the orchestrator spawns agents.
- Each node names a model tier, mapped per harness. On Claude Code: `large → opus`, `mid → sonnet`, `small → haiku`. See [Models and effort](models.md).
- Kiro stages get a write scope from the node’s `writes` field: `planning`, `code` (worktrees and the job folder) or `notes` (the job folder only). Claude stages do not yet have per-stage scopes (see [Risk register and due diligence findings](risks.md)).
- A read-only **explore** agent (Read, Grep, Glob) answers wide searches so stage agents keep a small context.

## Guard (`bin/guard.ts`, `bin/guard-lib/`)

A Bun script run as a `PreToolUse` hook (Claude Code, Kiro) or through a plugin (OpenCode) before each tool call. It exits 2 to block, with the reason on stderr.

**For shell tools** (`checkShell`):

1. Strips file-descriptor duplications (`2>&1`), then splits the command on `&&`, `||`, `;`, `|`, `&`, newlines, brackets, `$(` and backticks, including `$(` and backticks inside double quotes. An unclosed quote is blocked.
2. Checks the whole command and each segment against **deny**, then **ask**. In unattended mode, “ask” also blocks.
3. For each segment it tracks `cd`, then reads push arguments itself (`checkPush`: force, `+ref`, `:ref`, `--delete`, `--mirror`), checks access to other jobs’ worktrees and branches (`checkPeers`), checks hook-bypass flags (`checkFlags`), and finally requires an **allow** match.
4. Resolves each redirect target. A target containing `$` is blocked, and every other target is checked against the write rules.

**For write tools** (`checkWrites`): every path, including those inside OpenCode patch text, is resolved through its real path and checked against `no_write`: harness configs, `.git/`, and Alphonse’s `job.json`, `audit.log`, `audit.seal`, `config.json` and `standing.md`. When the stage has a write scope, the path must also fall inside it (`write_only`).

**Fail closed.** Any exception becomes a block (“the guard could not read this call”). The hook command itself exits 2 if `bun` is missing, because Claude Code treats a hook that cannot start (exit 1) as “allowed” (`src/tick/files/guard.ts`).

## Stage definitions (`nodes/`, `skills/`)

Each stage is a JSON node with `id`, `workflow`, `skill`, `model`, `writes`, a one-line `hint` and `on_demand` rules. `nodes/rules.md` is the shared rulebook for every stage: the enterprise checklist, the file format (status header, title, a TL;DR in one to three sentences), the no-real-customer-data rule, and the code-quality rules. `skills/` holds compact skill texts that are inlined into prompts, so Alphonse needs no other installed skill.

## Browser skill (`browser/`)

**Problem it solves.** Agents often need a real browser: to check a deployed page, read a dashboard behind single sign-on, or test a local app. Headless browsers have no access to the user’s signed-in sessions, and handing an agent a full browser profile is dangerous.

**Design.** `agent → browse.ts (CLI) → bridge on 127.0.0.1:9223 → Chrome extension → tabs in the blue "Agent" group`. The agent sees only tabs the user puts in that group, and clicking the extension icon grants or takes back access. When a page needs the human (sign-in, 2FA, payment), the agent hands the tab over. A card and a WAIT badge persist across reloads and redirects until the user is done.

**Security model** (`docs/browser-security.md`, tested by `browser/scripts/test/security.test.ts` and `attack.e2e.test.ts`):

- The extension has no content scripts, no `externally_connectable`, no web-accessible resources and no `runtime.onMessage` listener, so web pages cannot talk to it.
- Its CSP is `script-src 'self'; object-src 'self'`. It has no `scripting` permission and no `eval`, `Function`, string timers or WebAssembly.
- The bridge accepts the extension WebSocket only from the fixed extension origin, refuses any request carrying a browser `Origin`, requires a bearer token (a random UUID in a `0600` file) for CLI calls, accepts only known ops with typed fields, and refuses to run elevated (root, or a Windows High or System integrity token).
- The extension and bridge pair once with a short code, then prove a shared key to each other on every connection ([Cryptography inventory](security.md#cryptography-inventory)).
- User rules in the options page (allow and block lists, HTTPS only, block code-execution sites, block downloads, guard page scripts, block uploads and others) can be locked by Chrome enterprise policy (`managed_schema.json`). The bridge protocol has no settings operation, so **an agent can never relax its own rules**.
- The activity log keeps the last 200 commands, naming elements by label and never recording typed text.

## VS Code extension (`vscode/`)

**What problem it solves.** Starting Alphonse means opening a terminal in the right folder, starting the right CLI with the right model, and typing the skill prompt. That friction is small but repeated many times a day, and it is where people pick the wrong model or the wrong folder. The extension reduces it to one keystroke.

**What it does** (`vscode/extension.js`, 75 lines):

1. Registers **Open Alphonse** (`⌘⌥A` on macOS, `Ctrl+Alt+A` on Windows and Linux, a command palette entry and an editor title button).
2. Finds the first CLI that is installed, in the order set by `alphonse.clis` (default `claude`, `opencode`, `kiro`). It searches `PATH` plus common install folders (`~/.local/bin`, `~/.opencode/bin`, `~/.claude/local`, `/opt/homebrew/bin`, `/usr/local/bin`), because VS Code launched from a dock often has a shorter `PATH` than a shell.
3. Opens a terminal **in an editor tab** (not the bottom panel), in the first workspace folder, and sends `"Use the alphonse skill"` to the CLI.
4. Starts Claude Code and Kiro with `--model claude-opus-5.5 --effort high`, for that session only (nothing is written to CLI settings). OpenCode is left on its own defaults, because it needs a `provider/model` id and has no effort flag.

**Why it is built this way.**

| Decision                                                     | Why                                                                                                                                         | Trade-off                                                             |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| A launcher, not an in-editor agent UI                        | The value is in the CLI, the skill and the board. Re-implementing chat in VS Code would duplicate the board and tie Alphonse to one editor. | No inline diff review in the editor; the board is the review surface. |
| Plain JavaScript, no build step, no runtime dependencies     | Smallest possible attack and maintenance surface for a Marketplace package.                                                                 | No TypeScript type checking inside the extension itself.              |
| Terminal in an editor tab                                    | Agent sessions are long and wide; the bottom panel is too small.                                                                            | Opinionated layout.                                                   |
| Pin model and effort on the command line, not in settings    | It avoids changing the user’s global CLI configuration.                                                                                     | The model is hard-coded; changing it needs an extension release.      |
| Published through Trusted Publishing (`vsce publish --oidc`) | No long-lived Marketplace token stored in GitHub secrets.                                                                                   | Depends on the Marketplace’s OIDC support.                            |

Publisher `christopheralphonse`, package `alphonse-launcher`, needs VS Code `^1.80.0`, released separately through `.github/workflows/vscode-publish.yml`.

## Supporting scripts (`scripts/`)

| Script                                                                 | Purpose                                                                                                                                                            |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `route.ts`, `route-hook`, `route-rules.json`                           | A prompt hook that suggests stack-specific skills from the changed files. It never blocks a prompt.                                                                |
| `alphonse-teach-hook`                                                  | A `UserPromptSubmit` hook that adds narration instructions when Alphonse is mentioned.                                                                             |
| `statusline`                                                           | Claude Code status line: model, folder, branch, context, usage, last skill.                                                                                        |
| `autocommit`, `autocommit.ps1`                                         | An optional foreground auto-commit loop for personal use; it stops itself after 30 minutes.                                                                        |
| `check-private-names`, `check-private-history`, `check-commit-message` | Privacy guards run from `.githooks/` ([Privacy and leak prevention for the repository itself](security.md#privacy-and-leak-prevention-for-the-repository-itself)). |
| `ci/*`                                                                 | Version calculation, changelog, IOC scan, advisory sources, workflow-hardening validator.                                                                          |
| `build-dashboard.ts`                                                   | Bundles the dashboard and stamps its source hash.                                                                                                                  |
