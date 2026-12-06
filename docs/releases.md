# Releases

Every merge to `main` runs the **Release** workflow (`.github/workflows/release.yml`). It decides from the commit messages whether a release is due. Nobody bumps a version by hand and nothing is committed back to `main`.

## How the version is chosen

`scripts/ci/next-version.js` reads every commit since the last `v*` tag and takes the highest bump any of them asks for:

| Commit prefix                                                 | Bump  |
| ------------------------------------------------------------- | ----- |
| `!` after the type (`feat!:`) or a `BREAKING CHANGE:` footer  | major |
| `feat`                                                        | minor |
| `fix`, `perf`, `refactor`, `revert`                           | patch |
| `chore`, `docs`, `ci`, `test`, `style`, `build`, or no prefix | none  |

If no commit since the last tag asks for a bump, the workflow still runs and succeeds, but it creates no tag and no release. That is expected, not a failure.

When a bump is due, the workflow builds a source archive, attests its provenance, then creates the tag and a GitHub release with generated notes.

## What this means in practice

- The repo squash-merges, so the **PR title** becomes the commit message. Its prefix decides whether the merge releases.
- A `docs:` or `chore:` merge does not release. Its commits stay in the range, so the next `fix:` or `feat:` release includes them.
- To get a release from a small change, use `fix:` in the PR title (patch).

## Checking a release

```sh
gh run list --workflow Release --limit 5   # did it run
gh release list --limit 5                  # was a release created
node scripts/ci/next-version.js            # version the current main would get; empty means none
```
