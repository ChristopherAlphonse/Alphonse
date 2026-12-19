# Release and supply chain

Alphonse ships through three release trains (root package, browser extension and VS Code extension), each driven by Conventional Commits and a release PR that a human merges. This page lists the trains and the controls that protect the build and release pipeline.

| Train             | Workflow              | Tag          | Output                                                                              |
| ----------------- | --------------------- | ------------ | ----------------------------------------------------------------------------------- |
| Root package      | `release.yml`         | `v*`         | Source archive with build-provenance attestation, plus a GitHub release             |
| Browser extension | `browser-publish.yml` | `browser-v*` | GitHub release (the extension is loaded unpacked)                                   |
| VS Code extension | `vscode-publish.yml`  | `vscode-v*`  | Marketplace package via OIDC Trusted Publishing, plus a `.vsix` on a GitHub release |

Each train opens or updates a `release/*-next` PR, worked out by `scripts/ci/next-version.ts` from Conventional Commits (`feat` is minor; `fix`, `perf`, `refactor` and `revert` are patch; `!` or `BREAKING CHANGE` is major). Merging that PR publishes. Stale release PRs are closed automatically.

**Supply-chain controls.**

- Every action is pinned to a full commit SHA with a version comment, every checkout uses `persist-credentials: false`, every job has a timeout, and only the three release workflows may hold `contents: write`. `scripts/ci/validate-workflow-security.ts` enforces all of this.
- `bun install --frozen-lockfile --ignore-scripts` in CI: an exact lockfile, and no package lifecycle scripts.
- `bun audit`, an IOC scan (`scripts/ci/scan-supply-chain-iocs.ts`) and an advisory-source report (`supply-chain-watch.yml`), plus an NPMscan action (`npmscan.yml`).
- CodeQL for `actions` and `javascript-typescript`, weekly.
- Dependabot, weekly, for GitHub Actions and Bun (root and `vscode/`). `renovate.json` configures Renovate with a three-day minimum release age, digest-pinned Actions, security updates outside the schedule and weekly lockfile maintenance.
- `.github/SECURITY.md`: private vulnerability reporting, acknowledgement within 5 business days; only the latest release and `main` are supported.
