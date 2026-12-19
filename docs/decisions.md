# Decision records: pros, cons and alternatives

Each record on this page gives one major design decision, the evidence for it in the code, its pros and cons, the alternatives, and when to revisit it. Where a reason is inferred from the code rather than written down by the author, the record says so.

Each record gives the decision, the evidence in the code, the reasons, the costs, the alternatives that were available, and when the decision should be revisited. Where the reason is inferred from the code rather than written down by the author, it says so.

## Bun instead of Node.js

**Decision.** Bun is the only supported runtime and package manager (`package.json` `engines.bun >= 1.4.5`; `AGENTS.md`: “Bun is mandatory”).

**Evidence of real dependence, not just preference:**

- `bun:sqlite` for the session database (`src/job/sessions.ts`).
- `bun:ffi` to call libc `flock` for locking (`src/lib/lock.ts`).
- `Bun.serve` for the board and the bridge, including WebSocket upgrade.
- `Bun.build` for the dashboard bundle; `Bun.CryptoHasher`, `Bun.CookieMap`, `Bun.Glob`, `Bun.which` and `Bun.spawnSync` throughout.
- `bun test` for all 120 test files.
- TypeScript executed directly (`#!/usr/bin/env bun` on `.ts` entry points), with no compile step.

**Pros.**

- **Zero-install skill.** Users `git clone` and run. There is no `node_modules`, no transpile and no build step at install time. That matters because Alphonse is installed as an agent skill by symlink (`README.md`), not as a package.
- **One binary, one toolchain.** Runtime, package manager, test runner, bundler, SQLite and FFI in one tool, instead of Node plus `tsx`/`ts-node`, `better-sqlite3` (a native addon that needs compiling), a test framework and a bundler.
- **Fast start-up.** The guard runs before **every** tool call of every agent. Start-up latency is multiplied by thousands of calls per job, and Bun starts TypeScript noticeably faster than Node with a TypeScript loader. (This is the most likely main driver; inferred from the guard’s hot path.)
- **Smaller supply chain.** Fewer third-party packages means fewer packages to audit and pin.

**Cons.**

- **Runtime maturity and compatibility.** Bun is younger than Node. Some Node APIs behave differently, and regressions appear between minor versions, so the project must pin a minimum version.
- **Platform coverage.** `bun:ffi` into `libc.so.6` or `libc.dylib` makes the locking layer POSIX-only (`assertPosix`), which rules out native Windows for the engine. A Node version would face the same `flock` problem, but has more mature cross-platform locking packages.
- **Hiring and enterprise familiarity.** More engineers and more enterprise platform teams know Node. Some organizations allow only approved runtimes.
- **Vendor concentration.** Bun is developed by one company. If it stalled, porting the `bun:*` APIs would be a contained but real job: about a dozen call sites across SQLite, FFI, serve, build and test.

**Alternatives considered** (the first is inferred from the code’s history):

- **Python.** The code shows signs of a Python origin: `pyDumps` reproduces Python’s `json.dumps` byte-for-byte, and `fnmatch` reproduces Python’s `fnmatch.fnmatchcase` (`src/lib/json.ts`, `src/job/state.ts`, and the “TypeScript port” message in `src/lib/compat.ts`). This suggests the engine was ported from Python to TypeScript on Bun while keeping existing state files byte-compatible. It is an inference: the shallow git history in this snapshot does not show the port.
- **Node 22+ with `--experimental-strip-types`.** This would remove the TypeScript compile step, but still needs third-party SQLite, FFI, test and bundling packages.
- **Deno.** It offers similar all-in-one benefits and a permission sandbox, but has a smaller ecosystem, and the agent CLIs’ plugin ecosystems lean on Node and Bun.

**Revisit if** native Windows support for the engine becomes a requirement, or an acquirer’s platform policy forbids Bun.

## TypeScript with a native-speed toolchain (`tsrs`, `oxlint`, `oxfmt`)

**Decision.** TypeScript 7 in strict mode, type-checked by `tsrs` (with `tsc` kept as a reference), linted by type-aware `oxlint`, formatted by `oxfmt`.

**Pros:** `bun run check` stays fast enough for agents to run on every change, which matters when agents iterate; strict types catch the state-shape errors that matter most in an engine whose correctness is its product.
**Cons:** `tsrs 7.1.0-rc.1` is a release candidate, and the Oxc tools are younger than ESLint and Prettier, with fewer plugins.
**Alternatives:** ESLint, Prettier and `tsc` (slower, more mature); Biome.
**Revisit if** an RC regression blocks CI. `typecheck:reference` with `tsc` is the fallback, and it is already wired up.

## Local-first, loopback-only, with no server component

**Decision.** Everything runs on the developer’s machine. The board binds to `127.0.0.1` only. There is no hosted service, account or telemetry.

**Pros:** no data leaves the machine except through the agent CLI and git, which the user already trusts; no infrastructure to run, secure or pay for; no multi-tenant attack surface; works offline apart from the model provider.
**Cons:** no team-wide view across machines; no central policy enforcement; no remote approvals from a phone; each developer installs and updates their own copy.
**Alternatives:** a hosted control plane with local runners, which would be needed for team dashboards, central policy and SSO.
**Revisit if** the product moves to team or enterprise tiers. The audit log and job files are already structured (JSON lines and JSON), so shipping them to a central store is a contained change.

## Files plus an append-only log as the source of truth; SQLite only for sessions

**Decision.** Job state is `job.json` per job plus one JSON-lines `audit.log`. SQLite holds only the board-session index.

**Pros:** the state can be read with `cat`, diffed and backed up; agents and humans can read job files directly; atomic rename and `flock` are enough for one machine; the audit log replays into state, which is the core of tamper detection.
**Cons:** no query engine for job history; whole-file reads per job (fine at local scale); multi-machine concurrency is out of scope.
**Why SQLite for sessions only:** the Sessions view needs “which runs belong to which board session”, a relational join that is awkward in flat files. WAL mode and a 5-second busy timeout handle the board and loop writing at the same time.
**Alternatives:** SQLite for everything (loses easy reading by agents and the simple replay model); an event store.

## Platform cryptography instead of custom algorithms or third-party crypto libraries

**Decision.** Use only `node:crypto` (served by Bun) and WebCrypto. No crypto npm packages and no hand-written primitives.

**Pros:**

- **Correctness:** the platform implementations are widely reviewed and maintained. Writing your own cryptography is a well-known source of severe bugs.
- **Constant-time and CSPRNG guarantees** come built in (`randomBytes`, `getRandomValues`, `timingSafeEqual`).
- **No supply-chain exposure:** crypto packages are high-value targets, and there are none here.
- **The same code in both places:** the pairing module `browser/extension/pairing.js` is imported by both the extension (WebCrypto) and the Bun bridge, so both sides run identical logic.

**Cons:** limited to what WebCrypto offers (no X25519 in every browser, no Argon2 or scrypt); P-256 rather than Curve25519.
**Alternatives:** libsodium or TweetNaCl (adds a dependency and a WASM or JS crypto surface); hand-rolled code (rejected outright).

## SHA-256 for secrets, not Argon2id, bcrypt or scrypt

**Decision.** Secrets that must be checked without being stored (the board’s chat and human keys) are stored as plain SHA-256 digests and compared in constant time.

**Why that is correct here.** Argon2id, bcrypt and scrypt are **password** hashing functions. They are deliberately slow and memory-hard, so an attacker who steals a hash of a _low-entropy, human-chosen_ password cannot brute-force it cheaply. Alphonse never stores passwords. Its secrets are 256-bit random values from the OS CSPRNG. Brute-forcing a 256-bit random value is infeasible whatever the hash speed, so a slow hash adds no security, only latency on a path that runs on every chat command.

| Property                       | SHA-256 (used)                         | Argon2id                                                 |
| ------------------------------ | -------------------------------------- | -------------------------------------------------------- |
| Right for                      | High-entropy random secrets, integrity | Low-entropy human passwords                              |
| Cost per check                 | Microseconds                           | Tens to hundreds of milliseconds, by design              |
| Available without dependencies | Yes, in Bun and WebCrypto              | Bun has `Bun.password` (Argon2id); WebCrypto has nothing |
| Security gain here             | Already beyond brute force (2^256)     | None                                                     |

**When Argon2id would become the right choice:** if Alphonse ever adds user passwords or human-chosen PINs, for example a hosted team board with local accounts. Then use `Bun.password.hash` (Argon2id by default) with tuned memory and time costs. The **pairing code** is the one low-entropy secret today (60 bits). It is never stored as a hash; it is used once as an HKDF salt, expires in 10 minutes and allows 5 failures. Those controls, not hash slowness, bound guessing.

## ECDH + HKDF + HMAC pairing for the browser, not a static shared token

**Decision.** The extension and bridge run a one-time, code-confirmed ECDH exchange to derive a long-term key, then mutually authenticate on every connection with HMAC over fresh nonces.

**Pros:** the long-term key never crosses the wire, even during pairing (only public keys and HMAC proofs do); a man in the middle without the code derives a different key and fails the proof; each side proves itself on every connection, so a rogue local process pretending to be the bridge cannot drive the extension, and a rogue extension cannot use the bridge; revocation means deleting one file (`browse unpair`).
**Cons:** more moving parts than a pasted token; pairing must be redone per Chrome profile; P-256 rather than X25519 (a WebCrypto constraint).
**Alternatives:** a static token pasted into the extension (simpler, but the token would sit in extension storage and travel on every connection); Chrome Native Messaging (needs a host manifest installed in the OS, and the security doc deliberately grants no native-messaging permission).

## One git worktree per job

**Decision.** Each job works in `.worktrees/<id>` on its own branch (`feature/<TICKET>`), or a detached head for reviews.

**Pros:** the user’s own checkout is never touched by agents; several jobs can be in flight without stepping on each other; review worktrees stay pinned to the reviewed commit, so drift is detectable; the guard can block one job from reading or merging another’s worktree (`bin/guard-lib/peers.ts`).
**Cons:** disk use per job; build caches (such as `node_modules`) are duplicated per worktree; worktrees need cleanup (`job cleanup`, the board’s Worktrees popover).
**Alternatives:** branches in the main checkout (unsafe while a human works there); full clones (slower and heavier); containers (better isolation, much heavier set-up; see [no sandbox for the project’s checks](#no-sandbox-for-the-projects-checks)).

## Tamper evidence through a log replay and seal, not cryptographic signing

**Decision.** Detect state forgery by replaying the audit log and sealing its inode and size, rather than signing entries.

**Pros:** no key management; the replay catches the realistic attack (an agent editing `job.json` to approve its own spec or claim a commit), because the log would also need a matching `actor: human` line, which the guard blocks it from writing.
**Cons:** an adversary running as the user who bypasses the guard (for example, from inside a permitted script) could append forged lines or rewrite the log in place. A signature would not fix that either: the signing key would have to live on the same machine, under the same user.
**Alternatives:** signing with a key in the OS keychain behind a user-presence prompt (strong, but adds friction to every human click); writing the audit log to a remote append-only store (needs a server; see [local-first, loopback-only, with no server component](#local-first-loopback-only-with-no-server-component)).
**Revisit if** the threat model grows to include hostile local code, or if compliance needs non-repudiation.

## A guard that fails closed with deny > ask > allow, on top of each harness’s own permissions

**Decision.** Run one guard on every tool call in all three harnesses, even though each harness has its own permission system.

**Pros:** the harnesses’ permission modes differ, change between versions, and have “trust all” modes that users switch on; the guard is the one control that behaves the same everywhere; failing closed means a parsing gap blocks rather than allows.
**Cons:** command-text matching cannot see inside a permitted script; a strict allow list creates friction when a project uses an unlisted tool (the remedy is adding it to `policy/*`); every call pays for a Bun start-up.
**Alternatives:** relying on each harness alone (inconsistent); OS-level sandboxing such as seccomp, App Control or containers (stronger but platform-specific; see [no sandbox for the project’s checks](#no-sandbox-for-the-projects-checks)).

## Supporting three agent CLIs through one code path

**Decision.** Every change to how Alphonse drives agents must cover Claude Code, OpenCode and Kiro together (`AGENTS.md`: “Support every CLI”).

**Pros:** no lock-in to one model vendor; enterprises can use whichever CLI their policy approves; the same stage rules and guard apply everywhere.
**Cons:** the lowest common denominator in some places (OpenCode compaction, Kiro token counts and subagent ids are not available; see `docs/harnesses.md`); three sets of vendor behaviour to track; more tests.
**Alternatives:** one first-class harness with community adapters.

## No sandbox for the project’s checks

**Decision.** The gate runs `checks` directly on the host with `/bin/sh -c`.

**Pros:** works with any stack and any local toolchain, with no container images to maintain; checks run as fast as they do for the developer.
**Cons:** reviewing an untrusted branch executes its code as the user. This is the largest residual risk (T9, CWE-829).
**Alternatives:** running checks in a container (Docker or Podman) or microVM; the `bun run ci:local` script already shows the Docker pattern for this repo.
**Revisit:** first among the hardening items in [Risk register and due diligence findings](risks.md) for any organization that reviews external contributions.

## Committed dashboard bundle

**Decision.** `dashboard/dist/` is built and committed, stamped with a source hash, and CI fails if it is stale.

**Pros:** an installed skill needs no `bun install` and no React; what runs is exactly what was reviewed.
**Cons:** merge conflicts in generated files (resolved by rebuilding); larger diffs (marked as generated in `.gitattributes`).

## Small models by default, a large model only for the spec

**Decision.** Every node except `spec` uses the `small` tier (`haiku` on Claude Code), and `architecture-review` uses `mid`.

**Pros:** the spec removes ambiguity, so cheaper models can execute; much lower cost and latency per job; the gate and reviews catch the mistakes small models make.
**Cons:** more rounds on hard tasks; quality depends on spec quality.
**Revisit:** per project, by editing nodes. The VS Code launcher separately starts the _orchestrator_ on a large model (`claude-opus-5.5`, high effort), because orchestration benefits from stronger reasoning.

## Prompt layout for caching

**Decision.** Put every job-independent part of the prompt first and the job’s own details last.

**Pros:** provider prompt caches reuse the shared prefix across jobs at the same stage, which lowers cost and latency. A test fails if two jobs stop sharing the prefix.
**Cons:** constrains how prompts can be reorganized.

## Drive the user’s real Chrome, not a headless browser

**Decision.** The browser skill controls the user’s own signed-in Chrome through an extension and DevTools protocol access, limited to the tabs in one group.

**Pros:** agents can work behind SSO and 2FA without being given credentials; the human handles sign-in, 2FA and payments through the handoff card; everything is visible on screen.
**Cons:** the agent acts with the user’s sessions, so a mistake is a real action (mitigated by tab grouping, user rules and enterprise policy); it needs Chrome and a one-time unpacked-extension load.
**Alternatives:** Playwright or Puppeteer with a separate profile (safer by default, but cannot use the user’s sessions without copying credentials).

## Release automation through Conventional Commits and release PRs

**Decision.** Squash-merge PR titles decide the version bump. A bot opens a release PR, and a human merging it tags and publishes, with provenance attestation for the root archive and OIDC Trusted Publishing for VS Code.

**Pros:** versions and changelogs need no manual work; a human controls every release; signed provenance; no long-lived publishing token for the Marketplace.
**Cons:** depends on disciplined PR titles; `docs:` and `chore:` merges never release on their own; three separate release trains (root, browser, VS Code) to understand.
