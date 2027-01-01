# Decision records: pros, cons and alternatives

This page records the 18 design decisions that shape Alphonse. Each record states the decision, the code that shows it, what it buys, what it costs, the alternatives, and when to revisit it. Where a reason comes from reading the code rather than from the author, the record says so.

## Bun is the runtime

Bun is the only supported runtime and package manager. `package.json` requires `bun >= 1.4.5`, and `AGENTS.md` says “Bun is mandatory”.

#### How deep the dependence goes

- `bun:sqlite` stores the session database (`src/job/sessions.ts`).
- `bun:ffi` calls libc `flock`, or kernel32 `LockFileEx` on Windows, for locking (`src/lib/lock.ts`). See [Locking with flock](locking.md).
- `Bun.serve` runs the board and the browser bridge, including the WebSocket upgrade.
- `Bun.build` bundles the dashboard. `Bun.CryptoHasher`, `Bun.CookieMap`, `Bun.Glob`, `Bun.which` and `Bun.spawnSync` appear throughout.
- `bun test` runs all 127 test files.
- Bun runs the `.ts` entry points directly (`#!/usr/bin/env bun`), so there is no compile step.

#### Pros

- You install Alphonse with `git clone` and a symlink, because it ships as an agent skill. There is no `node_modules`, transpile or build step.
- Bun is the runtime, package manager, test runner, bundler, SQLite driver and FFI layer. On Node you’d add `tsx`, `better-sqlite3` (a native addon that has to compile), a test framework and a bundler.
- Fast start‑up. The guard starts before every tool call of every agent, thousands of times per job, so start‑up time adds up. Bun starts TypeScript faster than Node with a TypeScript loader. This is likely the main reason for the choice, inferred from the guard’s hot path.
- Fewer third‑party packages to audit and pin.

#### Cons

- Bun is younger than Node. Some Node APIs behave differently and minor versions can regress, so the project pins a minimum version.
- The locking layer is hand‑written per platform: `bun:ffi` loads `flock` from `libc.so.6` or `libc.dylib`, and `LockFileEx` from kernel32 on Windows. Node has mature cross‑platform lock packages instead.
- More engineers and enterprise platform teams know Node, and some organizations only allow approved runtimes.
- One company develops Bun. If it stalled, porting the `bun:*` call sites in SQLite, FFI, serve, build and test (about a dozen) would be a contained but real job.

#### Alternatives

- Node 22 or later with `--experimental-strip-types`. That removes the compile step but still needs third‑party SQLite, FFI, test and bundler packages.
- Deno. It offers the same all‑in‑one benefits plus a permission sandbox, but its ecosystem is smaller, and the agent CLIs’ plugin ecosystems lean on Node and Bun.

**Revisit when** the engine must run on native Windows, or your organization’s platform policy forbids Bun.

## TypeScript checked by `tsrs`, `oxlint` and `oxfmt`

The code is strict TypeScript 7. `tsrs` type‑checks it, with `tsc` kept as a reference, type‑aware `oxlint` lints it, and `oxfmt` formats it.

#### Pros

- `bun run check` stays fast enough for agents to run on every change.
- Strict types catch state‑shape errors, the bugs that matter most in an engine whose product is correctness.

#### Cons

- `tsrs 7.1.0-rc.1` is a release candidate.
- The Oxc tools are younger than ESLint and Prettier and have fewer plugins.

**Alternatives:** ESLint, Prettier and `tsc`, which are slower and more mature, or Biome.

**Revisit when** a release candidate regression blocks CI. `bun run typecheck:reference` runs `tsc` as the fallback and is already wired up.

## Everything runs on your machine

Everything runs on your machine. The board listens on `127.0.0.1` only, and there is no hosted service, account or telemetry.

#### Pros

- No data leaves the machine except through the agent CLI and git, which you already trust.
- No infrastructure to run, secure or pay for, and no multi‑tenant attack surface.
- It works offline, apart from the calls to the model provider.

#### Cons

- No team‑wide view across machines and no central policy enforcement.
- No remote approvals, for example from a phone.
- Each developer installs and updates their own copy.

**Alternatives:** a hosted control plane with local runners. Team dashboards, central policy and single sign‑on (SSO) would need one.

**Revisit when** the product moves to team or enterprise tiers. The audit log is JSON lines and job files are JSON, so shipping them to a central store is a contained change.

## Job state lives in files and an append-only log

Each job’s state lives in its own `job.json`, next to one shared JSON‑lines `audit.log`. SQLite holds only the board‑session index and one usage row per agent run.

#### Pros

- You can read state with `cat`, diff it and back it up, and agents read job files directly.
- Atomic rename plus `flock` is enough for one machine.
- The audit log replays into state, which is the core of tamper detection.

#### Cons

- No query engine for job history.
- Every read loads a whole job file. That’s fine at local scale.
- Concurrency across machines is out of scope.

**Why sessions use SQLite:** the Sessions view asks which runs belong to which board session, a relational join that is awkward in flat files. Write‑ahead logging (WAL) and a 5‑second busy timeout let the board and the loop write at the same time.

**Why usage rows use SQLite:** costs are added up by job, stage and model, and must outlast the run logs, which are pruned. New columns are only ever added, may be empty, and are added under a write lock, so the board and the loop can both open an old database. Old rows are kept as they were and never estimated. [Usage rows](data-and-state.md#usage-rows) lists the columns.

**Alternatives:** SQLite for everything, which loses direct reading by agents and the replay model, or a dedicated event store.

## Cryptography comes from the platform

Alphonse uses only `node:crypto`, as Bun provides it, and WebCrypto. There are no crypto packages and no hand‑written primitives.

#### Pros

- The platform implementations are widely reviewed. Hand‑written cryptography is a classic source of severe bugs.
- Constant‑time comparison and a cryptographically secure random number generator (CSPRNG) come built in: `timingSafeEqual`, `randomBytes`, `getRandomValues`.
- Crypto packages are high‑value supply‑chain targets, and Alphonse depends on none.
- The extension (WebCrypto) and the Bun bridge both import `browser/extension/pairing.js`, so both sides run identical logic.

#### Cons

- Limited to what WebCrypto offers: no Argon2 or scrypt, and no X25519 in every browser, so pairing uses P‑256.

**Alternatives:** libsodium or TweetNaCl, which add a dependency and a WebAssembly or JavaScript crypto surface. Hand‑rolled code was rejected outright.

## Secrets are hashed with SHA-256

The board stores its chat and human keys as plain SHA‑256 digests and compares them in constant time. These keys are random values, so a fast hash is enough.

Argon2id, bcrypt and scrypt are password hashes. They are slow and memory‑hard so that a stolen hash of a short, human‑chosen password can’t be cracked cheaply. Alphonse’s secrets are 256‑bit random values from the operating system’s CSPRNG. Nobody can brute‑force 2^256 values at any hash speed, so a slow hash would add only latency, on a path that runs on every chat command.

| Property             | SHA-256 (used)                         | Argon2id                                            |
| -------------------- | -------------------------------------- | --------------------------------------------------- |
| Built for            | High-entropy random secrets, integrity | Low-entropy human passwords                         |
| Cost per check       | Microseconds                           | Tens to hundreds of milliseconds, by design         |
| No dependency needed | Yes, in Bun and WebCrypto              | Bun has `Bun.password`; WebCrypto has no equivalent |
| Security gain here   | Already beyond brute force             | None                                                |

**Switch to Argon2id if** Alphonse ever adds user passwords or human‑chosen PINs, for example local accounts on a hosted team board. Use `Bun.password.hash`, which defaults to Argon2id, with tuned memory and time costs.

The pairing code is the one low‑entropy secret today, at 60 bits. It is never stored as a hash: it’s used once as an HKDF salt, expires after 10 minutes and allows 5 failures. Those three limits bound guessing.

## The browser pairs with a one-time code

The extension and the bridge pair once with an ECDH key exchange that you confirm with a code. That derives a long‑term key, and from then on each side proves itself on every connection with an HMAC over fresh nonces.

#### Pros

- Only public keys and HMAC proofs cross the wire, during pairing and after it. The long‑term key stays on each side.
- An attacker in the middle without the code derives a different key and fails the proof.
- Both sides authenticate on every connection, so a rogue local process can’t pose as the bridge, and a rogue extension can’t use it.
- Revoking access means deleting one file with `browse unpair`.

#### Cons

- More moving parts than a pasted token.
- You pair again for each Chrome profile.
- WebCrypto limits the curve to P‑256.

#### Alternatives

- A static token pasted into the extension. It’s simpler, but the token would sit in extension storage and travel on every connection.
- Chrome Native Messaging. Chrome requires a native messaging host manifest, and on Windows an installer‑created registry key ([native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)). The extension deliberately requests no native‑messaging permission.

## Each job gets its own git worktree

Each job works in `.worktrees/<id>` on its own `feature/<TICKET>` branch. Review jobs use a detached head.

#### Pros

- Agents never touch your own checkout.
- Several jobs can run at once without colliding.
- A review worktree stays pinned to the reviewed commit, so drift shows up.
- The guard blocks one job from reading or merging another job’s worktree (`bin/guard-lib/peers.ts`).

#### Cons

- Each job uses its own disk space, and build caches such as `node_modules` are duplicated per worktree.
- Worktrees need cleanup, through `job cleanup` or the board’s Worktrees popover.

#### Alternatives

- Branches in the main checkout, which is unsafe while you work there.
- Full clones, which are slower and heavier.
- Containers, which isolate better but take far more setup. See [Agents and checks run in an srt sandbox](#agents-and-checks-run-in-an-srt-sandbox).

## Tampering is detected by replaying the audit log

Alphonse detects forged state by replaying the audit log and sealing the log file’s inode and size. It doesn’t sign entries.

#### Pros

- No keys to manage.
- The replay catches the realistic attack: an agent editing `job.json` to approve its own spec or claim a commit. The forgery would also need a matching `actor: human` line in the log, and the guard blocks agents from writing one.

#### Cons

- A process running as you that bypasses the guard, for example inside a permitted script, could append forged lines or rewrite the log in place.
- Signing wouldn’t fix that, because the signing key would live on the same machine under the same user.

#### Alternatives

- Signing with a key in the operating system keychain behind a user‑presence prompt. It’s strong, but adds friction to every human click.
- Writing the audit log to a remote append‑only store, which needs a server. See [Everything runs on your machine](#everything-runs-on-your-machine).

**Revisit when** the threat model must cover hostile local code, or compliance requires non‑repudiation.

## One guard checks every tool call

One guard checks every tool call in all three agent CLIs, even though each CLI has its own permission system.

#### Pros

- The CLIs’ permission modes differ, change between versions, and include “trust everything” modes that users switch on. The guard behaves the same everywhere.
- It fails closed: when it can’t parse a command, it blocks it.

#### Cons

- Matching command text can’t see inside a permitted script.
- A strict allow list gets in the way when a project uses an unlisted tool. The fix is adding that tool to `policy/*`.
- Every tool call pays for one Bun start‑up.

#### Alternatives

- Relying on each CLI’s own permissions, which behave inconsistently.
- Operating system sandboxing such as seccomp, App Control or containers. It’s stronger, but platform‑specific. See [Agents and checks run in an srt sandbox](#agents-and-checks-run-in-an-srt-sandbox).

## Three agent CLIs share one code path

Every change to how Alphonse drives agents covers Claude Code, OpenCode and Kiro together. `AGENTS.md` makes this a rule: “Support every CLI”.

#### Pros

- No lock‑in to one model vendor, so an enterprise can use whichever CLI its policy approves.
- The same stage rules and guard apply everywhere.

#### Cons

- Some features drop to what all three support. OpenCode compaction, Kiro token counts and Kiro subagent ids aren’t available ([harnesses.md](harnesses.md)).
- Three vendors’ behavior to track, and more tests.

**Alternatives:** one first‑class CLI, with community adapters for the others.

## Agents and checks run in an srt sandbox

Every agent pass and every `checks` command runs under [Anthropic Sandbox Runtime](https://github.com/anthropics/sandbox-runtime) (`srt`), which uses `bubblewrap` on Linux and `sandbox-exec` on macOS. See [Agent sandbox](sandbox.md).

#### Pros

- One code path for all three CLIs and for the checks, wrapped around the whole process: file tools are covered as well as shell commands.
- No container images to maintain; checks still use the local toolchain.
- The guard's command rules keep working; the sandbox covers what they cannot see, such as a test file the agent wrote and ran.

#### Cons

- A new requirement: `srt`, and on Linux `bwrap`, `socat` and `ripgrep`.
- Each CLI's service hosts and state folders must be listed and kept current.
- Reads outside the credential stores stay open, so it isolates less than a container. `sandbox.runner: "sbx"` closes that with a Docker virtual machine, for a separate sign-in and Linux checks.

**Alternatives:** each CLI's own sandbox (they differ: Kiro's covers shell commands only, per [Kiro's docs](https://kiro.dev/docs/sandbox/)); a container or microVM for checks.

## The dashboard bundle is committed

The built dashboard in `dashboard/dist/` is committed and stamped with a hash of its source. CI fails if the bundle is out of date.

#### Pros

- An installed skill needs no `bun install` and no React.
- What runs is exactly what was reviewed.

#### Cons

- Generated files cause merge conflicts. Rebuilding resolves them.
- Diffs are larger. `.gitattributes` marks the bundle as generated.

## Small models do most stages

Every stage except `spec` uses the `small` model tier, which is `haiku` on Claude Code. The optional `architecture-review` stage uses `mid`.

#### Pros

- A good spec removes ambiguity, so cheaper models can carry it out.
- Each job costs far less and finishes faster.
- The gate and the reviews catch the mistakes small models make.

#### Cons

- Hard tasks take more rounds.
- Results depend on the quality of the spec.

**Revisit** per project by editing the stage files in `nodes/`. Separately, the VS Code launcher starts the orchestrator on a large model (`opus` on Claude Code, `claude-opus-5.5` on Kiro, high effort), because orchestration benefits from stronger reasoning.

## Prompts put shared text first

Every part of the prompt that doesn’t depend on the job comes first, and the job’s own details come last.

#### Pros

- The model provider’s prompt cache reuses the shared prefix across jobs at the same stage, which lowers cost and latency.
- A test fails if two jobs stop sharing the prefix.

#### Cons

- Prompts can’t be reorganized freely.

## Agents drive your own Chrome

The browser skill controls your own signed‑in Chrome through an extension and the DevTools protocol. It can only touch tabs in one tab group.

#### Pros

- Agents can work behind single sign‑on and two‑factor authentication without being given credentials.
- You handle sign‑in, two‑factor codes and payments yourself through the handoff card.
- Everything happens on screen where you can see it.

#### Cons

- The agent acts with your real sessions, so a mistake is a real action. Tab grouping, your site rules and enterprise policy limit the damage.
- It needs Chrome and a one‑time load of the unpacked extension.

**Alternatives:** Playwright or Puppeteer with a separate profile. That’s safer by default, but it can’t use your sessions without copying credentials.

## The CLI reaches Chrome through a bridge and an extension

The `browse.ts` CLI never talks to Chrome itself. It sends one HTTP request per command to a local bridge, the bridge relays it over a WebSocket to the extension, and the extension runs it with `chrome.debugger`. [Browser bridge protocol](browser-protocol.md) is the wire contract and [How the browser is controlled](browser.md#how-the-browser-is-controlled) covers the mechanism.

#### Pros

- The rules live in the extension, next to the browser, so they bind whatever the CLI sends. It checks each CDP method against an allowlist and each page against your site rules, and the bridge protocol has no settings operation, so an agent cannot relax them.
- The CLI is a new process for every command (`browser/scripts/browse.ts`). The bridge outlives it, one per user (`bridge.pid`), and holds the token, the pairing key, the one extension connection and the buffered console and network lines.
- The extension opens the connection (`new WebSocket` in `background.js`) to `127.0.0.1`, and the bridge upgrades only a request from the fixed extension origin.
- The CLI and the extension authenticate separately: a bearer token for the CLI, and a paired key with mutual proof for the extension.
- Access is per tab. A tab joins the "Agent" group when you click the extension icon, and leaves it when you click again.

#### Cons

- Three parts and two protocols. A change to an op touches the CLI, the bridge and the extension, and `PROTOCOL_VERSION` has to move with it.
- One more local process, and a one‑time load of the unpacked extension and pairing.
- Chrome shows a warning bar in every window of the profile while an extension is attached ([chrome.debugger](https://developer.chrome.com/docs/extensions/reference/api/debugger)).
- Chrome supports `chrome.debugger` only on a best‑effort basis for developer‑facing debugging extensions ([DevTools Protocol](https://chromedevtools.github.io/devtools-protocol/#extension)), and says CDP is not a supported public API for third parties and may change without notice ([FAQ](https://chromedevtools.github.io/devtools-protocol/#is-cdp-supported)). R14 in [Known risks](risks.md) tracks this.
- The extension must be reloaded when its ops change, and an old extension refuses newer ops.

#### Alternatives

- Chrome Native Messaging in place of the WebSocket. Chrome requires a native messaging host manifest, and on Windows an installer‑created registry key ([native messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging)). The extension deliberately requests no native‑messaging permission. See [The browser pairs with a one‑time code](#the-browser-pairs-with-a-one-time-code).
- Chrome's remote debugging port, driven from the CLI. Launching Chrome with `--remote-debugging-port` starts a local HTTP server that exposes REST endpoints and WebSocket connections for CDP ([DevTools Protocol](https://chromedevtools.github.io/devtools-protocol/#endpoints)). The allowlist and tab grants live in the extension today, and with the port they would have to live elsewhere. The repository does not record why it was not chosen.
- Content scripts in place of `chrome.debugger`. They run in an isolated world inside the page and can use only a short list of extension APIs directly (`dom`, `i18n`, `storage` and some of `runtime`); `chrome.debugger` is not on it ([content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)).
- The CLI hosting the WebSocket itself. Each command would be a new server, with no place to keep the extension connection or the event buffer.

**Revisit when** a second client needs the same Chrome.

## Releases come from PR titles and release PRs

The squash‑merged PR title decides the version bump. A bot opens a release PR, and when a human merges it, CI tags and publishes. The root archive gets a provenance attestation, and the VS Code extension publishes through OIDC Trusted Publishing.

#### Pros

- Versions and changelogs need no manual work, but a human still approves every release.
- Releases carry signed provenance.
- No long‑lived publishing token for the VS Code Marketplace.

#### Cons

- It depends on disciplined PR titles.
- `docs:` and `chore:` merges never trigger a release on their own.
- There are three separate release trains to understand: root, browser and VS Code.
