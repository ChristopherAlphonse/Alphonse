# Security architecture

Alphonse’s central security claim is that an agent can’t advance, approve or commit work without evidence, and can’t quietly rewrite the record of what happened. This page covers the threat model, every cryptographic primitive in use, authentication, audit integrity, command policy, repository privacy guards and the known gaps.

The formal argument is in `ASSURANCE_CASE.md`: ten threats (T1 to T10), seven design principles and seven CWE mappings. This page summarizes it and adds the cryptography inventory and the gaps.

## Threat model at a glance

| Actor                             | Trust                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------ |
| Local user                        | Trusted                                                                                    |
| Job engine (`bin/job`)            | Trusted as the only state writer, cross-checked against its own audit log                  |
| Stage agent                       | **Semi-trusted**: runs as the user and may make plain commits and pushes                   |
| Agent CLI (harness)               | Semi-trusted: enforces tool policy, and its trust-all modes are still covered by the guard |
| Board server                      | Trusted only for loopback requests carrying a cookie, a custom header and an in-memory key |
| Project repository and its checks | **Untrusted**: they may come from a branch under review                                    |
| Git remote                        | Semi-trusted: branch protection lives on the forge, outside Alphonse                       |

**The central claim:** an agent cannot advance, approve or commit work without evidence, and cannot quietly rewrite the record of what happened.

## Cryptography inventory

Alphonse implements **no cryptographic algorithm of its own**. Every primitive comes from the platform: Node’s `crypto` module (served by Bun’s BoringSSL-based implementation) on the server side, and the browser’s WebCrypto (`crypto.subtle`) in the Chrome extension.

| Purpose                                   | Primitive and parameters                                                                                               | Where                                                               | Why this one                                                                                                          |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Board session cookie                      | 32 random bytes (`randomBytes`), base64url                                                                             | `src/board/process/lifecycle.ts`, `src/board/server/security.ts`    | 256 bits from the OS CSPRNG; impossible to guess; lives only in memory and is reissued on each board start.           |
| Board sign-in code (`?c=`)                | 24 random bytes, base64url                                                                                             | same                                                                | 192 bits; exchanged once for the cookie; never written to disk.                                                       |
| Board chat key and human key              | 32 random bytes; only their **SHA-256** is written to disk (`0600`)                                                    | `lifecycle.ts`, `src/job/commands/shared.ts`                        | A process proves it holds the key without the key ever being stored. Comparison is constant-time (`timingSafeEqual`). |
| Spec approval binding                     | SHA-256 of `spec.md`, stored in `job.json` and checked on every read                                                   | `src/job/logic/human.ts`, `state.ts` `fileSha`                      | Any edit to the approved spec, however small, cancels the approval.                                                   |
| Gate tree binding                         | git tree object id from a scratch index (`write-tree`)                                                                 | `src/job/repo/repo.ts` `fingerprint`                                | Ties “checks passed” to an exact tree, so a later commit must contain exactly what was checked.                       |
| Generated-file stamp                      | SHA-256 over the file content                                                                                          | `src/tick/files/stamp.ts`                                           | Tells “Alphonse wrote this and nobody changed it” apart from a user edit, which is backed up before replacement.      |
| Dashboard bundle freshness                | SHA-256 over the sources, tsconfig and React versions                                                                  | `src/board/server/dashboard-hash.ts`                                | Detects a stale committed bundle in CI (`dashboard:check`).                                                           |
| Repeat-failure job id                     | First hex characters of SHA-256 of the failure signature                                                               | `src/job/logic/repeats.ts`                                          | A stable id, so the same failure maps to one fix job. Not a security use.                                             |
| Browser pairing: key agreement            | **ECDH on P-256** (ephemeral key pairs on both sides, non-extractable private keys)                                    | `browser/extension/pairing.js`, `browser/scripts/bridge/pairing.ts` | Standard, available natively in WebCrypto and Bun with no dependency.                                                 |
| Browser pairing: key derivation           | **HKDF-SHA-256**, salt = the 12-character pairing code, info = `"alphonse-browse pairing v1"`, 256-bit output          | same                                                                | Binds the derived key to the human-entered code, so a man in the middle without the code derives a different key.     |
| Browser connection: mutual authentication | **HMAC-SHA-256** over `role \n bridgeNonce \n extensionNonce`, with fresh 32-byte nonces from each side                | same                                                                | Each side proves the key on every connection; the nonces stop replay; the role label stops reflection.                |
| Pairing code                              | 12 characters from a 32-symbol Crockford-style alphabet (60 bits), 10-minute expiry, 5 failed attempts clear all codes | same, `browser/scripts/shared/config.ts`                            | Typeable by a human; brute force is capped by expiry and the failure limit.                                           |
| Bridge CLI token                          | `randomUUID()` (122 random bits) in a `0600` file                                                                      | `browser/scripts/bridge/bridge.ts`                                  | Only processes that can read the user’s files can call the bridge.                                                    |
| Constant-time comparison                  | `timingSafeEqual` (server); an XOR loop `sameText` (extension)                                                         | `security.ts`, `shared.ts`, `pairing.js`                            | Avoids leaking secrets through comparison timing.                                                                     |

**What is not encrypted, and why.** Alphonse does not encrypt data at rest, and the board is served over plain HTTP on loopback.

- **At rest:** the files are the user’s own source code and notes in their own project directory, protected by the operating system’s file permissions and whatever disk encryption the machine uses. Secrets Alphonse creates are written `0600` or kept only in memory.
- **In transit:** loopback traffic never leaves the machine. TLS would need a locally trusted certificate, which adds setup friction and certificate-management risk for no gain against an attacker who is not already running as the user. The real threats on loopback are cross-site requests and DNS rebinding, and those are handled by the `Host` check, the `SameSite=Strict` cookie and the custom header.

## Authentication and authorization

**Board.**

- Sign-in: a URL `http://127.0.0.1:PORT/?c=CODE`, printed to the user’s terminal, sets `alphonse-board-<port>=<session>; HttpOnly; SameSite=Strict; Path=/`. The page then moves itself to `/` with an HTML redirect rather than a 303, because Chrome treats a redirect from a script-opened link as cross-site and would withhold the `SameSite=Strict` cookie (`src/board/server/pages.ts`).
- Every request needs `Host` to be `127.0.0.1:<port>` or `localhost:<port>`, which defeats DNS rebinding.
- `POST` additionally needs a valid cookie **and** `x-alphonse: 1`. A cross-site form cannot set a custom header, which defeats CSRF.
- Request bodies are capped at 64 KiB.

**Human-only actions.** Which process makes a call decides whether it counts as human; no password or token is involved. `isHuman()` is a process-local flag that only the board’s `POST` handler sets, inside `asHuman()`. The CLI process that an agent runs can never be the board process, so `humanOnly()` refuses approve, commit and unblock from any agent. The audit log then records `actor: human` only for those calls, and `integrityProblems` rejects an approval or commit in `job.json` that has no matching human audit line.

**Board chat.** The chat’s agent gets `ALPHONSE_CHAT_KEY` in its environment, and `fromChatBar()` accepts chat-only commands (such as `edit`) only when that key hashes to `chat.sha256`. Stage agents never receive the key. The chat prompt, job context, standing rules, the open Docs page name and any files the bot reads go to the chosen CLI's model provider. What leaves the machine is listed in [Alphonse Bot](bot.md#what-leaves-your-machine); which shell rules each CLI enforces is in [Enforcement differs by agent CLI](bot.md#enforcement-differs-by-agent-cli).

**Environment hygiene.** `ALPHONSE_HUMAN_KEY` is deleted from the environment of every child the engine spawns: gate checks, git, commits and PR opening (`src/lib/git.ts`, `gate.ts`, `commit-prep.ts`, `open-pr.ts`).

## Integrity of state and audit

- **Append-only audit log.** Opened with `O_APPEND`; a short write throws (`src/lib/time.ts`).
- **Seal.** After each append, `audit.seal` records the log’s device, inode and size. If the log is later replaced (a new inode) or truncated (a smaller size), the seal is broken: a `violation` line is appended once, and every integrity problem names the broken seal. The board’s **Restore audit history** reseals after a human decision.
- **Cross-check.** `auditedState` replays the log for a job (create, advance, unblock, human approve, human commit, restore) and compares the result with `job.json` on every `advance`, `gate` and `commit`, and in each `queue` pass. Any mismatch parks the job as `needs-human`, with the reason in its note.
- **Write protection.** The guard blocks harness edit tools and shell redirects that target `job.json`, `audit.log`, `audit.seal`, `config.json` and `standing.md`.

**Limit.** The seal detects replacement and truncation, not an in-place rewrite that keeps the inode and does not shrink the file, and not a forged line appended by a process that bypasses the guard (for example, inside a permitted script). The log is not a hash chain. A hash chain would not stop an attacker who can also rewrite the chain, because the attacker runs as the same user and the key would have to live on the same machine. See [Tampering is detected by replaying the audit log](decisions.md#tampering-is-detected-by-replaying-the-audit-log) and [risk R6](risks.md).

## Command and file policy

- **Order of precedence:** deny beats ask, ask beats allow, and anything unnamed is blocked.
- **Always denied** (`policy/claude.json`): force pushes in every spelling, `--delete`, `--mirror`, `+ref` pushes, `git commit --amend`, `git reset --hard`, `git clean -f`, `--no-verify`, `git commit -n`, `core.hooksPath` changes, `aws s3 rm`, `curl -X POST`.
- **Ask (blocked when unattended):** `git checkout`, `switch`, `merge`, `rebase`, `cherry-pick`, `apply`, `am`, `config`, `clone`, `init`, `gc`, `prune` and similar.
- **Allowed:** read-only tools, plain `git add`, `commit` and `push`, `git rm <named path>`, and the project’s build, test and lint tools.
- **Policy self-healing:** an unattended loop reinstalls any missing or changed policy before its first pass (`policyGaps`).

## Privacy and leak prevention for the repository itself

- `.githooks/pre-commit` runs `check-private-history --ident` (blocks a work-specific git name or email) and `check-private-names` (scans every tracked and unignored file name and content).
- `.githooks/commit-msg` runs `check-commit-message` (blocks `Co-Authored-By` trailers and work-specific names) and `commitlint`.
- `.githooks/pre-push` scans the author, committer and message of every commit being pushed.
- The pattern list lives **outside the repository** (`$PRIVATE_NAMES_FILE`, otherwise `~/.config/calphonse-skills/private-names`), so the names to hide are never committed. The scripts print `file:line` or commit hashes, never the matched text. A missing or empty list is an error, not a pass.

## Known security gaps (from `docs/guard-hooks.md` and `ASSURANCE_CASE.md`)

| Gap                                                       | Effect                                                                                                                                                                                                                              | Status                                                                                                                                                            |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checks and agents run in a sandbox, not a container       | `checks` and agent passes run under `srt`: no writes outside the worktrees, job state and git folder, no reads of credential stores, network only to listed hosts. Reads elsewhere in the home folder stay open (CWE-829, partial). | Mitigated by default; see [Agent sandbox](sandbox.md). `sandbox.enabled: false` turns it off.                                                                     |
| PowerShell is not matched by the guard                    | On Windows, an interactive orchestrator in auto or bypass mode could run PowerShell unchecked. Headless passes still deny it.                                                                                                       | Open. Stage agents cannot call PowerShell.                                                                                                                        |
| Hook `onFailure` is not set                               | If the guard times out, Claude Code lets the call through. (A missing `bun` is already handled with exit 2.)                                                                                                                        | Open; the fix is a single setting.                                                                                                                                |
| No per-stage write scope on Claude Code                   | Claude stage agents share the orchestrator’s write rules; Kiro stages are scoped.                                                                                                                                                   | Open; `agent_type` in the hook event makes it possible.                                                                                                           |
| Skill-injected shell commands skip `PreToolUse`           | Needs `PreSkillShellCommand` (Claude Code 2.1.332+).                                                                                                                                                                                | Open; no skill in this repo injects commands.                                                                                                                     |
| Pattern matching cannot see inside permitted scripts      | `npm run lint -- --fix` or a build tool’s network use is seen only as the outer command (CWE-78, CWE-494 partial).                                                                                                                  | Inherent to command-text policy.                                                                                                                                  |
| Agent navigation to `localhost` is allowed in the browser | An agent can reach local services through the browser.                                                                                                                                                                              | Deliberate, so agents can test local apps; block it with the blocked-sites rule.                                                                                  |
| Board chat on Kiro and OpenCode has no shell allow-list   | The chat driver limits shell commands only on Claude Code (`--allowedTools`). Kiro runs with `--trust-tools=execute_bash,fs_read` and OpenCode with `run --auto`; the prompt and `bin/job` checks are the only limits.              | Open for the shell allow-list; the [agent sandbox](sandbox.md) bounds what those commands can reach. See [Alphonse Bot](bot.md#enforcement-differs-by-agent-cli). |
