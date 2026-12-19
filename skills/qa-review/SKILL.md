---
name: qa-review
description: "Strict maintainability review of the author's own changes, looking for moves that keep behavior and make the change much simpler."
---

# qa-review

Strict maintainability review of the author's own changes. Be ambitious: look for "code judo" moves that keep behavior and make the change dramatically simpler.

## Scope: the author's changes only

- Get the diff against the base branch. Every finding points to a line the diff adds or modifies, or to code whose behavior the diff directly changes. Never report old problems in untouched code, no side notes. If the diff cannot be obtained, stop and say so.
- Read untouched code only as evidence about the author's change (is there a canonical helper, is a layer boundary respected).
- Fixes are edits to the author's own change: simplify, move, split, or use an existing helper.

## Flag

- A reframing that would delete branches, helpers, modes or layers; refactors that only move complexity around.
- A file pushed from under 1000 lines to over by this diff.
- New ad-hoc conditionals, flags or nullable modes bolted onto unrelated flows; feature logic leaking into shared code or the wrong layer.
- Thin wrappers, identity helpers, "magic" generic handling hiding simple structure.
- Needless `any`/`unknown`/casts/optionals, loose ad-hoc object shapes, silent fallbacks hiding an unclear invariant.
- Copy-pasted logic; a bespoke helper where a canonical one exists.
- Independent work run sequentially, or related updates that can be left half-applied.
- "Temporary" branching likely to become permanent.

## Bar for a finding

Maintainability is where reviews drift into taste. A finding names the concrete cost (a branch that can now go wrong, a caller that must change in two places, a file that cannot be tested alone) and the smallest simplification. No consequence, no finding. One root cause is one finding. Never raise naming, formatting or a different pattern for working code.

## Verdict

Do not approve because behavior seems correct. Block when any of these holds unless the author justifies it: avoidable incidental complexity, a file past 1000 lines, tangled existing flow, scattered feature checks, unnecessary abstraction, duplicated helper or wrong layer.

Output: findings by severity, each with `file:line` and a concrete remedy, then the verdict (approve, or block with the blockers). Nothing about code the author did not change.
