# Dependencies

Alphonse has no runtime npm dependencies. The code that runs on your machine imports only Bun and Node.js built‑ins, plus React, which is bundled into the dashboard at build time, and Mermaid, which the build copies into it. Every other package is a development tool that never ships. This page lists what ships, what the tools are, what Alphonse builds itself instead of installing, and what that choice costs.

## Why so few

Every package you install is code that runs with your permissions, and a compromised package can reach everything Alphonse can: your source, your git credentials and your agent sessions. Alphonse keeps that surface as small as it can while still moving fast. The rule is to use the platform first, write a small module when the need is narrow, and add a package only when writing it would cost more than auditing it.

## What ships to your machine

Shipped code uses three sources, and none of them is installed at runtime.

| Source            | What Alphonse uses                                                                                                                                                      |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bun built‑ins     | `bun:sqlite`, `bun:ffi`, `Bun.serve`, `Bun.build`, `Bun.CryptoHasher`, `Bun.CookieMap`, `Bun.Glob`, `Bun.which`, `Bun.spawnSync`, `bun test`                            |
| Node.js built‑ins | `node:fs`, `node:path`, `node:os`, `node:crypto`, `node:child_process`, `node:url`, `node:net`                                                                          |
| Bundled at build  | `react`, `react-dom` and its one dependency `scheduler`, compiled into `dashboard/dist/app.js`. The bundle is committed, so an install never fetches them.              |
| Copied at build   | `mermaid`, copied unchanged into `dashboard/dist/mermaid.js` and loaded only inside the sandboxed diagram frame. The file is committed, so an install never fetches it. |

Mermaid draws the diagrams in Docs and in the editor preview. It is a pinned development dependency that the build copies into `dashboard/dist/mermaid.js`, so diagrams need no setup and an install never downloads it. Set `ALPHONSE_MERMAID` to a script of your own to use that build instead (`src/board/server/assets.ts`). The browser extension and the VS Code extension are plain JavaScript with no dependencies.

## Development tools

These packages are `devDependencies`. They run when you build, lint or test Alphonse, and never on a user’s machine.

| Package                                                         | What it’s for                                                       |
| --------------------------------------------------------------- | ------------------------------------------------------------------- |
| `tsrs`                                                          | Type checker for every TypeScript project in the repo               |
| `typescript`                                                    | Reference `tsc`, kept as a fallback (`bun run typecheck:reference`) |
| `oxlint`, `oxfmt`                                               | Linter and formatter                                                |
| `knip`                                                          | Finds unused files, exports and dependencies                        |
| `@commitlint/cli`, `@commitlint/config-conventional`            | Checks commit messages against Conventional Commits                 |
| `react`, `react-dom`                                            | Compiled into the dashboard bundle                                  |
| `mermaid`                                                       | Copied into the dashboard's committed files to draw diagrams        |
| `@types/bun`, `@types/node`, `@types/react`, `@types/react-dom` | Type definitions only, no code                                      |
| `@vscode/vsce` (in `vscode/`)                                   | Packages and publishes the VS Code extension                        |

Counting what they pull in, the root `bun.lock` lists 256 packages. 103 of those are builds for one specific platform, such as the `oxlint` binary for Linux on ARM, and an install fetches only the one for your machine, so about 150 land in `node_modules`. `vscode/bun.lock` lists 135 packages for `vsce`. `@vscode/vsce-sign` is the only package allowed to run an install script (`trustedDependencies`), and CI installs with `--ignore-scripts` anyway.

## Built in-house instead of a package

Where the need was narrow, Alphonse has a small module of its own. Each row names the package a project would commonly reach for, so you can see what was avoided.

| Need                                   | Common package                 | Alphonse’s version                                                   | Lines |
| -------------------------------------- | ------------------------------ | -------------------------------------------------------------------- | ----- |
| Render the Docs page and chat Markdown | `marked`, `markdown-it`        | `dashboard/lib/markdown.ts`                                          | 239   |
| Dashboard routing                      | `react-router`                 | `dashboard/lib/router.ts`                                            | 101   |
| Cross‑process file locks               | `proper-lockfile`              | `src/lib/lock.ts`, calling `flock` or `LockFileEx` through `bun:ffi` | 61    |
| Stable, ASCII‑only JSON output         | none                           | `src/lib/json.ts` (`formatJson`)                                     | 170   |
| Parse shell commands for the guard     | `shell-quote`                  | `bin/guard-lib/shell.ts`                                             | 122   |
| Glob matching for guard rules          | `minimatch`, `picomatch`       | `bin/guard-lib/glob.ts`, `matchesGlob` in `src/job/state.ts`         | 58    |
| Browser tool arguments                 | `commander`, `yargs`           | `browser/scripts/cli/args.ts`                                        | 40    |
| Process tables and killing a tree      | `ps-tree`, `tree-kill`         | `src/lib/compat.ts`                                                  | 141   |
| Git operations                         | `simple-git`, `isomorphic-git` | `src/lib/git.ts`, which runs the `git` command you already have      | 49    |
| Browser pairing protocol               | `libsodium`, `tweetnacl`       | `browser/extension/pairing.js`, on WebCrypto                         | 170   |

Bun also covers what would otherwise be the largest dependencies: `bun:sqlite` instead of `better-sqlite3`, `Bun.serve` instead of `express` and `ws`, `Bun.build` instead of a bundler, and `bun test` instead of a test framework. [Bun is the runtime](decisions.md#bun-is-the-runtime) explains that choice, and [Cryptography comes from the platform](decisions.md#cryptography-comes-from-the-platform) covers why there are no crypto packages.

## What building in-house costs

Owning a module means owning its bugs and its gaps. These are the known ones.

- The Markdown renderer covers what the docs use, and no more. It doesn’t render `_underscore_` italics or double‑backtick code spans, and a code block inside a numbered list restarts the numbering.
- The lock is two native calls to maintain: libc `flock` on Linux and macOS, kernel32 `LockFileEx` on Windows ([Locking with flock](locking.md)).
- The guard’s shell parser can’t see inside a script that a permitted command runs ([One guard checks every tool call](decisions.md#one-guard-checks-every-tool-call)).
- Every in‑house module needs its own tests. The lock, JSON, shell parser, glob, process, git and pairing modules have them. The Markdown renderer, the router and the browser argument parser don’t yet.

## How dependencies are guarded

CI installs from the exact lockfile with lifecycle scripts turned off, runs `bun audit` and an indicator‑of‑compromise scan, and Dependabot proposes updates to direct dependencies. A daily run of the same audit catches advisories in indirect ones. [Release and supply chain](supply-chain.md) lists every control.
