#!/usr/bin/env bash
# bin/job looks for installed skills as siblings of this repo (<skills>/<name>/SKILL.md).
# A CI checkout has none, so create empty stubs for the skills the tests name.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)/.."
for name in architecture-review aws code-review-frontend comment-reaper documentation-writer dotnet \
  lets-talk-about-it prd-mode prove-it-works python qa-review review-blind-spots security-review \
  simplify swe test-review; do
  mkdir -p "$root/$name"
  printf '%s\n' "---" "name: $name" "---" > "$root/$name/SKILL.md"
done
