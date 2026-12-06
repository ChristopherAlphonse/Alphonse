# Porting the harness from Python to TypeScript

Status: **in progress.** Phases 0 to 2 are done. Everything else is planned.

This page is the plan for moving `bin/*` from Python to TypeScript on [Bun](https://bun.sh), one phase at a time, until the Python implementation can be deleted. Each phase is one or more small pull requests. The repo works, and both implementations pass the tests, at every merge.

## Why

- **One language.** The dashboard (`dashboard/*.ts`) is already TypeScript. The engine, board server and dashboard can share types (`dashboard/types.ts`, `payloads.ts`) instead of keeping two copies in step by hand.
- **One toolchain.** Today a change needs Python, ruff, the Python `anti_slop` tool, Node, `tsc` and oxlint. After the port it needs Bun, `tsc` and oxlint.
- **Faster hooks.** The guard runs before tool calls. Measured on the same allowed command, 50 runs each:

  | Command                                  | Mean per call |
  | ---------------------------------------- | ------------- |
  | `python3 bin/guard`                      | 29 ms         |
  | `bun bin/guard.ts`                       | 9 ms          |
  | `python3 -c pass` (floor for Python)     | 13 ms         |
  | `bun` on an empty script (floor for Bun) | 4 ms          |
  | `node` on an empty script                | 25 ms         |

  The gain is about 20 ms per call. It is real but small next to an agent round trip, so speed is a bonus and not the reason. Use Bun and not Node: Node starts slower than Python.

## What exists today

| File                              | Lines       | Role                                                                                                              |
| --------------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------- |
| `bin/job`                         | 2,177       | Job state, pipeline, gate, worktrees, review, cleanup, `watch`. About 157 functions.                              |
| `bin/tick`                        | 1,071       | `setup`, `install`, `check`, policy and hook generation, the `loop`. About 66 functions.                          |
| `bin/board`                       | 979         | The local board server, agent chat engines (Claude, Kiro, OpenCode), sync, dashboard rebuild. About 50 functions. |
| `bin/guard`                       | 198         | The tool-call guard hook. Fails closed.                                                                           |
| `bin/_compat.py`                  | 119         | `flock`, process table, `kill_group`, Windows branches.                                                           |
| `bin/status`, `bin/alphonse-stop` | 84, 29      | Small commands.                                                                                                   |
| `tests/*.py`                      | about 5,400 | 17 files. `test_job.py` (1,587) and `test_tick.py` (1,250) are the largest.                                       |
| `scripts/*`, `pyproject.toml`     | small       | Python tooling wrappers, ruff config.                                                                             |
| `tools/anti_slop/`                | 42 files    | A Python lint tool the repo ships.                                                                                |

The harness uses only the Python standard library. No third-party Python package needs a replacement.

### Things that are easy to miss

1. **Extensionless entry points.** Skills, policies and tests call `bin/job`, `bin/tick` and `bin/board` by name. Allow rules look like `*/alphonse/bin/job *`. Names must stay.
2. **Generated hook files.** `tick install` writes `<harness>/hooks/alphonse-guard.py` and a rules JSON into the target project. The hook command is a string the harness runs.
3. **Hooks fail open on the wrong exit code.** A hook that exits 2 blocks. A hook that cannot start (for example `bun` missing from PATH) exits non-zero but not 2 in Claude Code, which means the call is **allowed**. The Bun hook command must therefore be wrapped so a missing runtime exits 2.
4. **File locking.** `_compat.flock` uses `fcntl.flock`. Bun has no built-in `flock`. This needs a decision (see Phase 2).
5. **Windows.** `_compat.py` has a `ctypes` branch for process handles, start times and process groups. The port needs an equivalent, or an explicit decision to drop Windows.
6. **Tests that import the engine in-process.** `test_tick.py`, `test_job.py` and `test_integrity.py` load the Python files with `SourceFileLoader` and call internals. These cannot be re-pointed at a TypeScript build. They must be rewritten as `bun test` unit tests.
7. **Tests that bind fixed ports.** `test_autowatch` classes share one worker for that reason (`tests/run.py`).
8. **Docs that name Python.** `SKILL.md` and `docs/*` mention `python` in the stack table and in commands.

## How we keep it safe

### One switch, two implementations

Every `bin/<name>` stays a launcher during the migration. It runs the TypeScript version when `ALPHONSE_IMPL=ts` and the Python version otherwise. The default flips to `ts` one command at a time, only after that command's exit criteria are met. The Python version is deleted only in Phase 7.

Rollback of any phase is the one-line revert of its default.

### Same tests, both implementations

- **CLI-level tests** (most of `test_job.py`, `test_pipeline.py`, `test_review_workflow.py`, `test_guard.py` and others) run a subprocess. They gain an `ALPHONSE_IMPL` switch, like `GUARD_IMPL=ts` in `tests/test_guard.py`, and run against both. A phase is not done until the same suite passes under both values.
- **In-process tests** are ported to `bun test` in the same phase as the code they cover, then the Python copy is deleted in Phase 7.
- **Golden-state check.** For each phase, replay a recorded sequence of commands (create, advance, gate, route, close) with both implementations in clean directories and diff `.planning/alphonse/**`. Any difference is a bug in the port unless the PR says why.

### Rules for every phase PR

- Conventional commit titles (`feat:`, `refactor:`, `test:`, `docs:`), per `commitlint.config.js`.
- `npm run verify` passes.
- Behaviour is ported, not redesigned. Any intentional behaviour change gets its own PR.
- No new runtime dependencies without a line in the PR saying why. Prefer `node:` built-ins and Bun APIs.

## Phases

### Phase 0: Foundations

- [x] Prove the approach on the smallest security-critical file: `bin/guard.ts` passes all 76 tests in `tests/test_guard.py` (`GUARD_IMPL=ts`).
- [x] Layout, decided: new TypeScript goes in `src/` (`src/lib/*`, `src/job/*`, `src/tick/*`, `src/board/*`). `bin/guard.ts` stays in `bin/` because it is a hook script run directly. A command's `bin/<name>` becomes a launcher only in the phase that ports it, because a launcher with no TypeScript behind it has nothing to run, and renaming the Python source breaks the tests that load it by path. An extensionless launcher is a `#!/usr/bin/env bun` file with `import "../src/<name>.ts"`.
- [x] Toolchain, decided: `tsconfig.base.json` holds the strict flags (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax` and the rest). `src/` and `bin/` extend it. `dashboard/` keeps its older options, because the full set gives 177 errors there and fixing them is its own PR (it also needs `dashboard/dist` rebuilt). `npm run check` runs `oxfmt --check`, `oxlint`, type-aware `oxlint` on `bin` and `src` (`lint:types`, backed by `tsrs`), `tsrs --fast` on all three projects, and `bun test src`. `tsc` stays as `typecheck:reference` until `tsrs` has been compared on more of the port; on a probe file with three errors they printed the same diagnostics.
- [x] Add `tsconfig` for `src/` (it also covers `bin/*.ts`) and extend `npm run typecheck` to cover it. `oxlint` already scans everything; `bin/guard.ts` had 28 lint errors, now fixed.
- [x] `ALPHONSE_IMPL`, decided: it is added to a command's launcher and test helper in the phase that ports that command. The guard already has its own switch, `GUARD_IMPL=ts`, in `tests/test_guard.py`.
- [x] Add a `bun test` script (`npm run test:ts`) and one smoke test (`src/smoke.test.ts`: the guard blocks when its rules file is missing). Not yet wired into `npm run verify` or CI, which wait on the CI Bun step below.
- [x] CI installs Bun, pinned by version and checksum: the `bun` npm package (1.4.5) is in `package-lock.json`, and `ci.yml` runs its installer after `npm ci --ignore-scripts`. No new action is needed. `engines` in `package.json` requires Bun 1.4.5 or newer.

**Exit:** `npm run verify` is green with both toolchains and an empty `src/` builds and tests.

### Phase 1: Guard cutover

- [x] `tick install` writes `alphonse-guard.ts` (a copy of `bin/guard.ts`) and a hook command that runs it with Bun.
- [x] The hook command is wrapped so a missing or broken `bun` exits 2, not 1. `src/hook.test.ts` removes `bun` from PATH and expects a block.
- [x] Remove the `.py` hook from the generated files for all three harnesses (Kiro, Claude, OpenCode). The OpenCode plugin runs `bun` directly. `tick install` deletes an older install's `alphonse-guard.py`.
- [x] `test_guard.py` and `test_tick.py` now run the installed `.ts` hook. The `GUARD_IMPL` switch is gone because the Python guard is no longer installed.
- [x] Differential test in `src/hook.test.ts`: about 3,000 commands built from the installed rules, run through both guards, exit codes compared. It goes when `bin/guard` goes in Phase 7.

**Exit:** all 76 guard tests and the differential test pass. `bin/guard` (Python) is no longer installed anywhere.

### Phase 2: Shared core (`src/lib`)

Port what every later phase needs, with `bun test` unit tests for each:

- [x] `src/lib/compat.ts`: process alive, start time, process table, `killGroup`, `terminate`, detached spawn. **Decision: Windows is not ported.** Each call throws "not supported on Windows" there. Say so if you need it and it becomes its own PR (`bun:ffi` to kernel32, or PowerShell as `_compat.py` does).
- [x] `src/lib/lock.ts`. **Decision: `bun:ffi` to libc `flock`** on the same `job.lock` file as `bin/job`, so Python and TypeScript exclude each other while both exist, and a crashed holder frees the lock. Re-entrant per process; the callback must be synchronous (a lock held across an `await` is shared by everything interleaved with it, so `board` needs a decision in Phase 5).
- [x] `src/lib/json.ts`: `stripJsonc`, `readJson`, `writePrivate`, and `pyDumps`, which prints JSON byte for byte like Python `json.dumps` (`", "` and `": "` separators, escaped non-ASCII, `indent`, `sort_keys`) so the golden-state diff of `.planning/alphonse/**` is clean. Floats are the one gap (`1.0` vs `1`).
- [x] `src/lib/git.ts`: `git`, `gitOut`, `gitFiles`. There is no `git_text` in the Python source, so there is nothing to port.
- [x] `src/lib/time.ts` (`now`, `audit`) and `src/lib/errors.ts` (`die`, `need`, `Refused`, `runMain`). `die` throws; the entry point sets the exit code (1 for `job`, 2 for `tick`).
- [x] `src/lib/config.ts`: `loadConfig`, `checkCommands`, and the defaults and protected-path floor from `bin/job`.

**Exit:** each helper has a test that matches the Python behaviour, including the error paths.

### Phase 3: Small commands

- [x] `bin/status` is now `bin/status.ts`, self-contained like the guard. `tick install` copies it to `.claude/hooks/alphonse-status.ts`, runs it with `bun`, and deletes an older install's `alphonse-status.py`. The Python `bin/status` is gone: nothing needs it for a differential test.
- [x] `bin/alphonse-stop` is a Bun launcher over `src/alphonse-stop.ts`. The symlink setup in `tick alias` is unchanged. It still stops the Python `board` and `tick` by name, so the `pkill` patterns stay until Phases 4 and 5.
- [x] Windows: decided, not ported (see Phase 2). `alphonse-stop` prints "not ported to Windows yet" and exits there. The Python version had Windows branches; they are gone.

**Exit:** the status tests in `test_tick.py` and the alias tests in `test_autowatch.py` and `test_tick.py` pass on the TypeScript commands. There is no `ALPHONSE_IMPL` switch for these two: like the guard, the Python copies were removed.

### Phase 4: `tick`

Split by concern, in this order, one PR each:

1. Policy builders: `shell_policy`, `claude_rules`, `opencode_rules`, `kiro_permissions`, `project_allow`, `shadowed`, `covers`.
2. Gap checks: `claude_gaps`, `opencode_gaps`, `kiro_gaps`, `stage_gaps`, `policy_gaps`, `guard_gaps` (`tick check`).
3. Installers: `merge_claude_settings`, `unmerge_shared_settings`, `install_claude_settings`, stage file generation, `cmd_setup`, `cmd_install`, `cmd_print`, `cmd_alias`.
4. The loop: `run_pass`, `loop_step`, `cmd_loop`, `cmd_run`, `cmd_stop`, timeouts and process-group stop.

**Order problem found when starting Phase 4 (handled below):** steps 3 and 4 cannot be ported before part of Phase 6a. `tick` loads `bin/job` as a Python module (`job_module()`) and reads `read_state`, `BASE_ORDER`, `NODES`, `load_catalog` and `PIPELINE_FILE` to build the stage agent files and the `stamp()` hash. The stamp is a sha256 over Python's `json.dumps(..., sort_keys=True)`, so the TypeScript copy must reproduce that text exactly. Steps 1 and 2 (policy builders, gap checks without stage files) stand alone. Port the pipeline and node reading from 6a first, then steps 3 and 4.

**Done so far:** `bin/tick.ts` handles `install`, `check`, `print`, `list`, `setup` and `alias`; `bin/tick` hands those to it when `ALPHONSE_IMPL=ts`. Everything else, including the loop, goes back to the Python `bin/tick`. A golden check on scratch projects (`print`, then `install` and `check`, then a tree diff) matched Python byte for byte for claude and kiro. The loop, `run` and `stop` are ported too (`src/tick/run.ts`) on the Phase 2 `lock` and `compat` helpers, with the owner registry moved to `src/job/owners.ts`. Checked by hand with a fake agent: a pass, a timeout (exit 124, the whole group stopped), a second loop refused, `tick stop`, and the usage errors. Left: the `opencode` golden check (see below), and flipping the default after the UAT. `alphonse-stop` now matches `tick.ts` as well as `tick`.

**Found on the way:** `policy/opencode.policy.jsonc` ends with trailing commas (line 306), which strict JSON rejects. Both the Python and the TypeScript `tick` refuse it, so `tick print opencode` fails today. Fix the file or teach `strip_jsonc` to drop trailing commas.

**Exit:** all of `test_tick.py` (1,250 lines) runs under both values, with the in-process parts ported to `bun test`. `probe_harness.py` still passes.

### Phase 5: `board` and the dashboard

- [x] Server: `Handler` routes, static files, 403 on path escape, `bind`, `port_listening`, `exit_when_idle`, `shut_down`. Done. Checked with curl and `src/job/job.test.ts`. No test sends a `..` path to try to escape.
- [x] Agent engines: `run_agent`, `ask`, Kiro session file, Claude and OpenCode paths, `Busy` and `AuthBlocked` errors. Done. claude is tested with a fake CLI in `src/job/flow.test.ts`; opencode and kiro are written but never run, and no real CLI was run.
- [x] Sync and worktree reports (`run_sync`, `worktree_report`, `remove_worktree`). Done. Status and the worktree list were checked with curl; the sync run, Remove button and the board restarting itself were not exercised.
- [ ] Dashboard rebuild: replace `dashboard/build.mjs` with `bun build`, and check `dist` stays in step (`dashboard:check`). **Not done:** `dashboard:build`, `dashboard:check` and the board rebuild still use `node dashboard/build.mjs`.
- [ ] Share request and response types between `src/board` and `dashboard/types.ts`, then delete the duplicates. **Not done:** `src/board` does not import `dashboard/types.ts`; the types are still duplicated.

**Order problem found when starting Phase 5 (Phase 6 is now written, so the board can follow):** the board is a thin HTTP shell over `bin/job`, not a separate program. `bin/board` loads `bin/job` as a module (`load_engine()`) and calls it in-process: `all_jobs`, `snapshot`, `jobdir`, `pipeline_order`, `pipeline_custom`, `proposal_state`, `act_until`, `config`, `audit`, `ACTIONS` (every board button) and the `CTX.human` flag, which is what marks a request as coming from a person. A TypeScript board cannot run until those exist in TypeScript, which is most of Phase 6 (6a read paths, 6b transitions and `ACTIONS`). The pieces that do not touch `job` (static files and CSP, sessions, favicons, chat log, sync, worktree report and remove, agent engines, ports, idle exit) can be ported first but would have nothing to serve.

**Exit:** `test_watch.py`, `test_autowatch.py`, `test_board_chat.py`, `test_dashboard_build.py` pass under both values. A manual check: start the board, click through a job, chat, and stop it.

### Phase 6: `job`

The largest file, so it goes last and in four steps. Each step is its own PR with its own exit criteria.

- **6a. Read paths.** Job load/save, `stack`, `times`, `queue`, `procs`, `brief`, pipeline reading (`read_state`, `compile_state`, `pipeline_show`), node and catalog loading (`nodes/*.json`).
- **6b. Transitions.** `advance` and every `from_*` rule, `route`, `progress`, `note`, `edit`, `standing`, `act`, round counting, the audit trail.
- **6c. Gate.** `cmd_gate`, `run_check`, `coverage_check`, `tests_touched`, protected paths, fingerprints, integrity and worktree problems.
- **6d. Git and cleanup.** Worktree make/release, `commit`, `review-branch`, `close`, `prune`, `retire`, `cleanup`, `stop-proc`, owner registry, `watch`.

**Exit for each:** `test_job.py`, `test_job_finish.py`, `test_pipeline.py`, `test_review_workflow.py`, `test_prove_workflow.py`, `test_nodes.py`, `test_integrity.py` pass under both values, the in-process tests for that area are ported, and the golden-state replay shows no diff.

### Phase 7: Retire the Python implementation

- [ ] Flip every launcher default to `ts`, run one full release cycle, then remove the switch. **Partly done:** the switch is removed and launchers run Bun; no release cycle ran with `ts` as the default.
- [x] Delete `bin/*` Python sources, `bin/_compat.py`, `tests/*.py`, `tests/run.py`, `scripts/_tooling.py` and the Python script wrappers.
- [x] Replace `scripts/test`, `scripts/lint`, `scripts/format`, `scripts/check` with Bun or npm equivalents. Decide the fate of `scripts/check-private-names` and `scripts/check-commit-message`. Done. `npm test` runs `bun test src`, `npm run check` runs format, lint, types and tests. Decision: `scripts/check-private-names` and `scripts/check-commit-message` stay (they are bash).
- [x] Decide about `tools/anti_slop`. It lints Python, so it either goes or is replaced by oxlint rules. Decision: removed, not replaced with oxlint rules, so its Python checks are gone.
- [x] Remove `pyproject.toml`, ruff and `setup-python` from CI (`.github/workflows/ci.yml`, `codeql.yml`) and the Python call in `.githooks/commit-msg`. Done. The `.githooks/commit-msg` hook never called Python.
- [ ] Update `SKILL.md`, `README.md` and `docs/*`: install steps, requirements (Bun on PATH) and commands. **Not done:** only `docs/harnesses.md` and `docs/guard-hooks.md` are updated. `README.md` and `SKILL.md` do not yet say Bun must be on PATH.
- [x] Update `ASSURANCE_CASE.md` and `.github/dependabot.yml` for the new toolchain.

**Exit:** no `.py` file or Python reference is left that is not a stack-skill row in `SKILL.md`, and `npm run verify` is green in CI.

## Risks and open questions

| Risk                                             | What to do                                                                                                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A missing `bun` makes the guard hook fail open.  | Wrap the hook command so it exits 2. Test it. (Phase 1.)                                                                                                                              |
| `flock` has no Bun built-in.                     | Decide the locking approach before porting `job`. (Phase 2.)                                                                                                                          |
| Windows support.                                 | Keep it with a Bun-compatible branch, or say plainly that it is dropped. Do not let it drift.                                                                                         |
| Subtle regex differences.                        | The first port already hit one: Python `re.match` anchors at the start and JavaScript `RegExp.test` does not. Use anchored regexes in the port and add tests for each pattern family. |
| Python `shlex` and `os.path.realpath` semantics. | Covered by the guard port. Reuse `src/lib` helpers and keep their tests.                                                                                                              |
| Bun version drift.                               | Pin the version in CI and in `package.json` (`engines`).                                                                                                                              |
| Users who only have Python.                      | State Bun as a requirement in the README and in `tick check`, with a clear error.                                                                                                     |
| `job` is large.                                  | Split into modules during the port (`state`, `pipeline`, `gate`, `git`, `cleanup`) so each reviews on its own.                                                                        |

## Progress

| Phase               | Status                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0. Foundations      | Done: guard proof of concept, strict tsconfig base, `bun test`, type-aware lint, layout and launcher decisions, Bun in CI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 1. Guard cutover    | Done: `tick install` writes the Bun guard, fail-closed wrapper, differential test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2. Shared core      | Done: `src/lib/*` with 29 `bun test` tests, flock interop with Python checked by hand                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 3. Small commands   | Done on macOS and Linux: `status.ts` and the `alphonse-stop` launcher. Windows is not ported (decided)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 4. `tick`           | Written behind `ALPHONSE_IMPL=ts`: all of `tick` in `bin/tick.ts`, `src/tick/*`, `src/job/pipeline.ts` (6a) and `src/job/owners.ts` (part of 6d). Default still Python until the UAT                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 5. `board`          | Written behind `ALPHONSE_IMPL=ts` (`bin/board.ts`, `src/board/*`): HTTP server, sessions and CSP, static and frame files, job file read and save, chat for claude, opencode and kiro, sync, worktree report and remove, `ensure`/`stop`/`watch`, idle exit. Started live and checked with curl: login cookie, jobs, stages, boards, engines, sync, worktrees, a button action, 403 without a session. Not ported: `ALPHONSE_DEV=1` supervise (Python board runs instead), Windows, `bun build` for the dashboard (still `node build.mjs`). No chat turn was run against a real agent CLI. Default not flipped |
| 6. `job` (6a to 6d) | Written behind `ALPHONSE_IMPL=ts` (`bin/job.ts`, `src/job/*`): read paths, transitions, the gate, git and cleanup, `procs`, `pipeline`, `queue`, `times`, and the board's `ACTIONS` and chat instructions. A scripted run of 73 commands (a full build from create to ready, a failing gate, review, prove and investigate jobs, pipeline changes) matched Python on output, exit codes and every `.planning` file. Default not flipped                                                                                                                                                                       |
| 7. Retire Python    | Done without the Python UAT, at the user's request: launchers now run Bun directly, `bin/_compat.py`, `tests/`, `tools/anti_slop`, `pyproject.toml, ruff and the Python scripts are deleted, CI and dependabot no longer use Python. The Python suites never ran against the port; many in-process tests (job, board, pipeline, watch) were deleted, not ported, so that behaviour is covered only by the golden diffs and `bun test src`                                                                                                                                                                     |

**Lint:** `format:check`, `lint`, `lint:types` and `typecheck` are clean as of the Phase 7 change.
