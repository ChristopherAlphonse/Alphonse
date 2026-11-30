#!/usr/bin/env bash
# bin/job and the node tests look for installed skills as siblings of this repo
# (<skills>/<name>/SKILL.md). A CI checkout has none, so create empty stubs for
# every skill the nodes and the tests name.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
extra="architecture-review aws code-review-frontend documentation-writer dotnet python security-review"
names="$( { grep -rhoE '"skill": *"[a-z0-9-]+"' "$repo/nodes" | sed -E 's/.*: *"([a-z0-9-]+)"/\1/'; printf '%s\n' $extra; } | sort -u)"
for name in $names; do
  mkdir -p "$repo/../$name"
  printf '%s\n' "---" "name: $name" "---" > "$repo/../$name/SKILL.md"
done
