# Dashboard

The board's web UI lives in `dashboard/`. It is written in TypeScript only: there are no hand-written or committed `.js` files.

## Imports

Import dashboard modules through the `@/` alias, which points at `dashboard/` (set in `dashboard/tsconfig.json`), and keep the `.ts` extension:

```ts
import { requireElement } from "@/lib/dom.ts";
```

Tests may use relative paths or the alias. `mock.module` must use the same specifier as the module under test imports.

## Build

`scripts/build-dashboard.ts` bundles with `Bun.build` into `dashboard/dist/`, which is git-ignored:

| Entry              | Output                  | Format                                   |
| ------------------ | ----------------------- | ---------------------------------------- |
| `app.ts`           | `dist/app.js`           | ES module, loaded by `index.html`        |
| `mermaid-frame.ts` | `dist/mermaid-frame.js` | Classic script, loaded by `mermaid.html` |

The board server rebuilds on start and on each page load when any `dashboard/**/*.ts` or `dashboard/tsconfig.json` is newer than the bundles (`src/board/server/dashboard.ts`). A failed build keeps the last good `dist/`. The server serves only those two bundles; CSS is still served straight from `dashboard/styles/`.

`bun run dashboard:build` builds by hand. `bun run dashboard:check`, part of `bun run check`, builds into a throwaway folder and fails on any bundling error.

## Live reload

There is no separate dev server. Edit a `.ts` file under `dashboard/` and save: the open board reloads with the change within about two seconds. Each jobs poll (`dashboard/store/poll.ts`, every 2 s) asks the server to rebuild if sources changed, and the server returns the bundle stamp in `X-Dist`. When the stamp changes, the page reloads and restores its layout and open editors from storage. It does not reload while an editor has unsaved text.

Bun's own HMR is not used: it serves pages through `Bun.serve` routes, which bypass the board's session and host checks in `src/board/server/`.
