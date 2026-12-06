# Porting the harness from Python to TypeScript

Status: **in progress.** Phase 0 is partly done. Everything else is planned.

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
- [ ] CI installs Bun, pinned by version and checksum like the other actions.

**Exit:** `npm run verify` is green with both toolchains and an empty `src/` builds and tests.

### Phase 1: Guard cutover

- [ ] `tick install` writes `alphonse-guard.ts` (or a compiled single file) and a hook command that runs it with Bun.
- [ ] The hook command is wrapped so a missing or broken `bun` exits 2, not 1. Add a test that removes `bun` from PATH and expects a block.
- [ ] Remove the `.py` hook from the generated files for all three harnesses (Kiro, Claude, OpenCode). The OpenCode plugin text in `tick` calls the guard as a subprocess and needs the same change.
- [ ] Run `test_guard.py` and `test_tick.py` (hook install and `check` gaps) under both values.
- [ ] Add differential tests: replay a few hundred real commands through both guards and compare exit codes.

**Exit:** all 76 guard tests and the differential test pass. `bin/guard` (Python) is no longer installed anywhere.

### Phase 2: Shared core (`src/lib`)

Port what every later phase needs, with `bun test` unit tests for each:

- [ ] `compat`: process alive, process start time, process table, `kill_group`, `terminate`, detached spawn. Includes the Windows branch or the decision to drop it.
- [ ] Locking. Decide between `bun:ffi` to libc `flock`, a lock directory with a PID and start-time check, or `proper-lockfile`-style semantics. The choice must keep `locked`/`serialized` behaviour from `bin/job`.
- [ ] JSON and JSONC reading (`strip_jsonc`, `read_json`), atomic and private file writes (`write_private`).
- [ ] Git helpers (`git_out`, `git_files`, `git_text`).
- [ ] Time, audit line format, `die`.
- [ ] Config loading and `check_commands` (`docs/commands.md` is the spec).

**Exit:** each helper has a test that matches the Python behaviour, including the error paths.

### Phase 3: Small commands

- [ ] `bin/status` (84 lines).
- [ ] `bin/alphonse-stop` (29 lines), including the symlink setup in `tick setup`.

**Exit:** `test_cleanup.py` and the alias tests in `test_tick.py` pass under both values.

### Phase 4: `tick`

Split by concern, in this order, one PR each:

1. Policy builders: `shell_policy`, `claude_rules`, `opencode_rules`, `kiro_permissions`, `project_allow`, `shadowed`, `covers`.
2. Gap checks: `claude_gaps`, `opencode_gaps`, `kiro_gaps`, `stage_gaps`, `policy_gaps`, `guard_gaps` (`tick check`).
3. Installers: `merge_claude_settings`, `unmerge_shared_settings`, `install_claude_settings`, stage file generation, `cmd_setup`, `cmd_install`, `cmd_print`, `cmd_alias`.
4. The loop: `run_pass`, `loop_step`, `cmd_loop`, `cmd_run`, `cmd_stop`, timeouts and process-group stop.

**Exit:** all of `test_tick.py` (1,250 lines) runs under both values, with the in-process parts ported to `bun test`. `probe_harness.py` still passes.

### Phase 5: `board` and the dashboard

- [ ] Server: `Handler` routes, static files, 403 on path escape, `bind`, `port_listening`, `exit_when_idle`, `shut_down`.
- [ ] Agent engines: `run_agent`, `ask`, Kiro session file, Claude and OpenCode paths, `Busy` and `AuthBlocked` errors.
- [ ] Sync and worktree reports (`run_sync`, `worktree_report`, `remove_worktree`).
- [ ] Dashboard rebuild: replace `dashboard/build.mjs` with `bun build`, and check `dist` stays in step (`dashboard:check`).
- [ ] Share request and response types between `src/board` and `dashboard/types.ts`, then delete the duplicates.

**Exit:** `test_watch.py`, `test_autowatch.py`, `test_board_chat.py`, `test_dashboard_build.py` pass under both values. A manual check: start the board, click through a job, chat, and stop it.

### Phase 6: `job`

The largest file, so it goes last and in four steps. Each step is its own PR with its own exit criteria.

- **6a. Read paths.** Job load/save, `stack`, `times`, `queue`, `procs`, `brief`, pipeline reading (`read_state`, `compile_state`, `pipeline_show`), node and catalog loading (`nodes/*.json`).
- **6b. Transitions.** `advance` and every `from_*` rule, `route`, `progress`, `note`, `edit`, `standing`, `act`, round counting, the audit trail.
- **6c. Gate.** `cmd_gate`, `run_check`, `coverage_check`, `tests_touched`, protected paths, fingerprints, integrity and worktree problems.
- **6d. Git and cleanup.** Worktree make/release, `commit`, `review-branch`, `close`, `prune`, `retire`, `cleanup`, `stop-proc`, owner registry, `watch`.

**Exit for each:** `test_job.py`, `test_job_finish.py`, `test_pipeline.py`, `test_review_workflow.py`, `test_prove_workflow.py`, `test_nodes.py`, `test_integrity.py` pass under both values, the in-process tests for that area are ported, and the golden-state replay shows no diff.

### Phase 7: Retire the Python implementation

- [ ] Flip every launcher default to `ts`, run one full release cycle, then remove the switch.
- [ ] Delete `bin/*` Python sources, `bin/_compat.py`, `tests/*.py`, `tests/run.py`, `scripts/_tooling.py` and the Python script wrappers.
- [ ] Replace `scripts/test`, `scripts/lint`, `scripts/format`, `scripts/check` with Bun or npm equivalents. Decide the fate of `scripts/check-private-names` and `scripts/check-commit-message`.
- [ ] Decide about `tools/anti_slop`. It lints Python, so it either goes or is replaced by oxlint rules.
- [ ] Remove `pyproject.toml`, ruff and `setup-python` from CI (`.github/workflows/ci.yml`, `codeql.yml`) and the Python call in `.githooks/commit-msg`.
- [ ] Update `SKILL.md`, `README.md` and `docs/*`: install steps, requirements (Bun on PATH) and commands.
- [ ] Update `ASSURANCE_CASE.md` and `.github/dependabot.yml` for the new toolchain.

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

| Phase                    | Status                                                                                                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0. Foundations           | Almost done: guard proof of concept, `bun test` script and smoke test, `src/tsconfig.json` with typecheck, lint clean, layout and launcher decisions. Left: Bun in CI, which needs a pinned action commit SHA |
| 1. Guard cutover         | Not started                                                                                                                                                                                                   |
| 2. Shared core           | Not started                                                                                                                                                                                                   |
| 3. Small commands        | Not started                                                                                                                                                                                                   |
| 4. `tick`                | Not started                                                                                                                                                                                                   |
| 5. `board` and dashboard | Not started                                                                                                                                                                                                   |
| 6. `job` (6a to 6d)      | Not started                                                                                                                                                                                                   |
| 7. Retire Python         | Not started                                                                                                                                                                                                   |
