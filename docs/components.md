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
3. Adds `tests-touched` (source changed but no test changed fails, unless the build stage gave a reason), `tests-kept` (the oracle check), `checks-kept` (no new suppression comment, empty error handler or “not implemented” stub, and no change to a lint, format or type-check config, unless the approved spec names the file) and optional `coverage`. The config files it knows are listed in `src/job/logic/check-config.ts`. A new one fails only when the project already sets that tool up, and a new `tsconfig` never does. It does not see settings kept in a shared file such as `package.json` or `pyproject.toml`; add those to `protected_paths` if no job should touch them.
4. Computes the **tree fingerprint**: `git read-tree HEAD`, `git add -A` and `git write-tree` into a scratch index, so the user’s real index is never touched (`fingerprint` in `repo.ts`). A later commit must match this tree.
5. Writes `GATE: PASS|FAIL`, `TREE: <sha>` and `REASON:`, appends failures to `lessons.md` for the next round, writes `round-N/repair.md` for the repair stage, and audits the result.

## Tick loop (`bin/tick`, `src/tick/`)

**Role.** Installs the per-harness policy, then drives stages unattended. [The tick loop](tick-loop.md) covers each tick, the CLI probe, timeouts and every command in detail.

- `tick setup|install|check|print|doctor`: writes the harness files ([Harness adapters and policy](#harness-adapters-and-policy-srctick-policy)). Files it writes carry a stamp (`alphonse-gen v1 sha256:<digest>`, `src/tick/files/stamp.ts`). A file of the same name that Alphonse did not write is backed up as `<file>.alphonse-backup` before it is replaced. Generated files are added to `.git/info/exclude` so `git status` stays clean.
- `tick loop <harness>`: the unattended driver ([How a stage pass works](architecture.md#how-a-stage-pass-works)). It refuses a harness that differs from `config.json` and never reads `PATH` to choose one.
- **Compaction** (`src/tick/run/compaction.ts`): `compact_at` (default 50%) reaches Claude Code through `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` and `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (by model tier, or `stage_compact_window`), and Kiro through `.kiro/settings/cli.json`. OpenCode gets it as `compaction.buffer`, the share to keep free, through `OPENCODE_CONFIG_CONTENT`.
- **Step limits** (`src/tick/core/steps.ts`): the five agents that only read and report have a most number of turns, on the CLIs that support one ([Harnesses](harnesses.md#step-limits)).
- **Login guard**: if a harness refused its login, an `auth-<harness>.block` file stops further passes until the user signs in.

## Board server and dashboard (`src/board/`, `dashboard/`)

**Server.** `Bun.serve` on `127.0.0.1`, trying ports 8766 to 8776 (`src/board/process/lifecycle.ts`). It serves the dashboard page, `/api/*` JSON, and two committed bundles. It rebuilds the bundle on request only in a checkout that has `node_modules/react`.

**Human actions.** `POST` routes run their action inside `asHuman(...)`, which flips a process-local boolean for the duration of the call (`src/job/state.ts`). No CLI process can set it, so the board process is the only place a human action can originate.

**Authentication** (detail in [Authentication and authorization](security.md#authentication-and-authorization)): a one-time sign-in code in the link, exchanged for an `HttpOnly; SameSite=Strict` session cookie scoped to the port. Every `POST` also needs a loopback `Host` header and a custom `x-alphonse: 1` header.

**Dashboard.** React 19 views for the board canvas, side panel, chat, file editor, a Docs page that renders `docs/` (including this guide) with Alphonse Bot answering questions about the open page, and the Sessions, Worktrees and Sync popovers. The file editor is an uncontrolled textarea, so polling never moves the caret. Live reload works by polling every 2 seconds and comparing the bundle’s `source-hash` stamp. Bun’s own hot reload (HMR) isn’t used, because its routes bypass the board’s host and session checks (`docs/dashboard.md`).

**Agent engines** (`src/board/engines/`): drivers for the three CLIs, used by the chat (`ask.ts`), comment posting (`post.ts`) and PR opening (`open-pr.ts`). Comment posting runs Kiro with a narrow tool allowlist (`execute_bash`, `fs_read`, and three GitLab MCP tools), and its prompt forbids approving, merging, pushing or editing.

## Harness adapters and policy (`src/tick/`, `policy/`)

One policy per harness, in that harness’s own format: `policy/claude.json`, `policy/opencode.policy.jsonc` and `policy/kiro.json`. The Claude policy has 27 deny, 60 ask and 260 allow rules. `policy/opencode.policy.jsonc` remains the legacy `permission.bash` input to `loadPolicy("opencode")`; `tick install opencode` writes V2 `opencode.jsonc` with ordered `permissions`, `agents` and `policies`.

| Harness  | Pass command                                                                                       | Files `tick setup` writes                                                                                            |
| -------- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| claude   | `claude -p <prompt> --output-format stream-json --verbose`                                         | `.claude/settings.local.json` (merged, with a backup), guard hook, status hook, `.claude/agents/alphonse-<stage>.md` |
| opencode | `opencode run --standalone --format json --agent alphonse-<stage> <prompt>`                        | `opencode.jsonc`, guard files, `.opencode/plugins/alphonse-guard.js`                                                 |
| kiro     | `kiro-cli chat --v3 --output-format stream-json --trust-tools=read_file --agent alphonse <prompt>` | `.kiro/agents/*.json` with inline hooks and per-stage write scopes, guard files                                      |

**Per-stage restrictions** (`src/tick/files/agents.ts`):

- Stage agents lose subagents, web fetch and web search. OpenCode's stage agents deny `subagent`, `webfetch`, `websearch` and `generate_image`, then allow `subagent` `alphonse-explore`; the explore agent denies `edit`, `shell`, `subagent`, `webfetch`, `websearch` and `generate_image`. Kiro stages lose `subagent` except `subagent/alphonse-explore`. Only the orchestrator spawns agents.
- Each node names a model tier, mapped per harness. On Claude Code: `large → opus`, `mid → sonnet`, `small → haiku`. See [Models and effort](models.md).
- Kiro and OpenCode stages get a write scope from the node’s `writes` field: `planning`, `code` (worktrees and the job folder) or `notes` (the job folder only). Kiro uses one guard rules file per write area; OpenCode uses each agent's ordered `edit` permissions (broad deny, area allows, `NO_WRITE` denies). Claude stages do not yet have per-stage scopes (see [Known risks](risks.md)).
- A read-only **explore** agent (Read, Grep, Glob) answers wide searches so stage agents keep a small context.

## Guard (`bin/guard.ts`, `bin/guard-lib/`)

A Bun script run as a `PreToolUse` hook (Claude Code, Kiro) or through a plugin (OpenCode) before each tool call. It exits 2 to block, with the reason on stderr.

**For shell tools** (`checkShell`):

1. Strips file-descriptor duplications (`2>&1`), then splits the command on `&&`, `||`, `;`, `|`, `&`, newlines, brackets, `$(` and backticks, including `$(` and backticks inside double quotes. An unclosed quote is blocked.
2. Checks the whole command and each segment against **deny**, then **ask**. In unattended mode, “ask” also blocks.
3. For each segment it tracks `cd`, then reads push arguments itself (`checkPush`: force, `+ref`, `:ref`, `--delete`, `--mirror`), checks access to other jobs’ worktrees and branches (`checkPeers`), checks hook-bypass flags (`checkFlags`), and finally requires an **allow** match.
4. Resolves each redirect target. A target containing `$` is blocked, and every other target is checked against the write rules.

**For write tools** (`checkWrites`): every path, including those inside OpenCode patch text, is resolved through its real path and checked against `no_write`: harness configs, `.git/`, and Alphonse’s `job.json`, `audit.log`, `audit.seal`, `config.json` and `standing.md`. When the stage has a write scope, the path must also fall inside it (`write_only`).

**Fail closed.** Any exception becomes a block (“the guard could not read this call”). The hook command itself exits 2 if `bun` is missing, because Claude Code treats a hook that cannot start (exit 1) as “allowed” (`src/tick/files/guard.ts`). The OpenCode plugin throws when the guard exits non-zero, including when it cannot start.

## Stage definitions (`nodes/`, `skills/`)

Each stage is a JSON node with `id`, `workflow`, `skill`, `model`, `writes`, a one-line `hint` and `on_demand` rules. `nodes/rules.md` is the shared rulebook for every stage: the enterprise checklist, the file format (status header, title, a TL;DR in one to three sentences), the no-real-customer-data rule, and the code-quality rules. `skills/` holds compact skill texts that are inlined into prompts, so Alphonse needs no other installed skill. A skill may keep longer material in `references/`, which a stage reads only when its node names the file: `security-review` has one per audit lane.

## Browser skill (`browser/`)

Lets agents use tabs in your own signed‑in Chrome through a paired extension and a local bridge, limited to one tab group and to the rules you set. [Browser skill](browser-skill.md) covers why it exists, how it works, setup and its security controls.

## VS Code extension (`vscode/`)

A launcher that opens your agent CLI in an editor tab with the Alphonse skill loaded, in one keystroke. [VS Code extension](vscode-extension.md) covers what it does, its settings and why it’s built this way.

## Supporting scripts (`scripts/`)

| Script                                       | Purpose                                                                                             |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `route.ts`, `route-hook`, `route-rules.json` | A prompt hook that suggests stack-specific skills from the changed files. It never blocks a prompt. |
| `alphonse-teach-hook`                        | A `UserPromptSubmit` hook that adds narration instructions when Alphonse is mentioned.              |
| `statusline`                                 | Claude Code status line: model, folder, branch, context, usage, last skill.                         |
| `autocommit`, `autocommit.ps1`               | An optional foreground auto-commit loop for personal use; it stops itself after 30 minutes.         |
| `check-commit-message`                       | Rejects a commit message with a `Co-Authored-By` trailer. Run from `.githooks/commit-msg`.          |
| `ci/*`                                       | Version calculation, changelog, IOC scan, advisory sources, workflow-hardening validator.           |
| `build-dashboard.ts`                         | Bundles the dashboard and stamps its source hash.                                                   |
