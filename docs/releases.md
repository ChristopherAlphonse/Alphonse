# Releases

Every merge to `main` runs the **Release** workflow (`.github/workflows/release.yml`). It decides from the commit messages whether a release is due, and if so proposes it as a pull request. Nothing is released until a person merges that pull request, and nobody bumps a version by hand.

## How a release happens

1. **A release PR is proposed.** When `package.json`'s version already has a `v*` tag, the workflow works out the next version (below). If one is due, it opens or updates a single `chore: release vX.Y.Z` pull request from the `release/next` branch that bumps `package.json` and adds the version's section to `CHANGELOG.md`. Later merges update the same pull request.
2. **Merging it releases.** After that merge, `package.json` holds a version with no tag. The next run sees this, builds a source archive, attests its provenance, then creates the tag and a GitHub release with generated notes.

The workflow opens the release PR with the `RELEASE_PR_TOKEN` secret when it is set, because pull requests opened with the default token do not start CI.

## How the version is chosen

`scripts/ci/next-version.ts` reads every commit since the last `v*` tag and takes the highest bump any of them asks for:

| Commit prefix                                                 | Bump  |
| ------------------------------------------------------------- | ----- |
| `!` after the type (`feat!:`) or a `BREAKING CHANGE:` footer  | major |
| `feat`                                                        | minor |
| `fix`, `perf`, `refactor`, `revert`                           | patch |
| `chore`, `docs`, `ci`, `test`, `style`, `build`, or no prefix | none  |

If no commit since the last tag asks for a bump, the workflow still runs and succeeds, but it proposes no release. That is expected, not a failure. It also closes any release PR still open, so a PR for a version that already shipped never lingers. The VS Code workflow does the same for `release/vscode-next`.

## What this means in practice

- The repo squash-merges, so the **PR title** becomes the commit message. Its prefix decides whether the merge releases.
- A `docs:` or `chore:` merge does not propose a release. Its commits stay in the range, so the next `fix:` or `feat:` release includes them.
- To get a release from a small change, use `fix:` in the PR title (patch), then merge the release PR it opens.

## Checking a release

```sh
gh run list --workflow Release --limit 5   # did it run
gh pr list --head release/next             # the release PR waiting to merge
gh release list --limit 5                  # was a release created
bun scripts/ci/next-version.ts             # version the current main would get; empty means none
```

## VS Code extension

The extension in `vscode/` releases on its own, through `.github/workflows/vscode-publish.yml`:

1. Every push to `main` that changes `vscode/` opens or updates a `chore(vscode): release vscode-vX.Y.Z` PR. The version comes from the Conventional Commits since the last `vscode-v*` tag, with the same bump rules as above. The PR bumps `package.json` and adds the section to `CHANGELOG.md`.
2. Merging that PR publishes to the Marketplace through Trusted Publishing (`vsce publish --oidc`), tags `vscode-vX.Y.Z` and attaches the `.vsix` to a GitHub release.

Build a package locally with `cd vscode && bun install && bun run package`.
