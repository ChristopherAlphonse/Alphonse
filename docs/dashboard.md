# Dashboard

The board's web UI lives in `dashboard/`. Write it in TypeScript (`.ts`) and React (`.tsx`) only. `dashboard/dist/` is generated: never edit it by hand.

## Imports

Import dashboard modules through the `@/` alias, which points at `dashboard/` (set in `dashboard/tsconfig.json`), and keep the file extension:

```ts
import { requireElement } from "@/lib/dom.ts";
import { Icon } from "@/components/icon.tsx";
```

Tests may use relative paths or the alias. `mock.module` must use the same specifier as the module under test imports.

## React

New UI is React 19 function components with hooks. React views: the board canvas (`board/canvas/`), the side panel (`panel/`), the board list and filter tabs (`nav/`), the chat (`ask/`), the editor tabs, status line and page title (`nav/editor-tabs.tsx`, `nav/page-status.tsx`), the file editor (`editor/`), the Docs page (`docs/`), and the Sessions (`board/runs/`), Worktrees (`board/worktrees/`) and Sync (`sync/`) popovers. Each open editor is its own React root on a `.ed` element under `<body>`, created by `openEditor`. The textarea is uncontrolled: its value is assigned once on mount, so polls and re-renders never move the caret, selection or scroll. The preview pane renders empty in React and is painted from `lib/markdown.ts` in a layout effect. `use-editor-file.ts` owns save and the file poll. The address holds where you are: `#/<board>/<job>/<file>`, with `?show=needs` or `?show=done` for the filter and `?sessions` while the Sessions drawer is open (`lib/route-format.ts`, `lib/router.ts`). Opening a board, job, file or the drawer adds a history entry; a filter change replaces the current one, so Back and Forward walk places, not filters. The fit-to-window zoom follows a ResizeObserver on `#canvas` and `#lanes`, never a timer, because the canvas slides for 0.25 s whenever the side bar or panel changes. `#meta` is written from an effect, so `poll.ts` and the sync popover can still post a notice there; the next board update replaces it. Popovers open and close through `showPopover()`, which returns focus to their button. The chat's state is a `useSyncExternalStore` store (`ask/store.ts`), because `app.ts` and the editor's comment box call `ask.setEngines`, `restoreChat` and `requestAnswer` from outside React.

| Rule              | Do                                                                                                                                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Files             | kebab-case file names (`run-pane.tsx`), PascalCase components (`RunPane`), one feature per folder (`board/runs/`).                                                                                                                   |
| Shared components | `dashboard/components/`. Feature-only components stay in the feature folder.                                                                                                                                                         |
| Entry             | A feature's `index.tsx` exports one `init…()` that `app.ts` calls. It calls `createRoot` on the feature's element from `index.html`.                                                                                                 |
| Data              | One hook per feature owns fetching and polling (`use-runs-data.ts`, `use-worktree-report.ts`, `use-sync-status.ts`). Components receive data through props.                                                                          |
| State             | `useState` in the feature's top component; pass values and callbacks down. No module-level mutable state, except a store shared across roots and read through `useSyncExternalStore` (`lib/popovers.ts`).                            |
| Effects           | Only for syncing with things outside React: timers, document listeners, and elements outside the root. Clean each one up.                                                                                                            |
| Elements outside  | Elements in `index.html` that another module also uses (such as `#runs-btn`) are reached through `createPortal` or an effect, never moved.                                                                                           |
| Board state       | `state` in `store/state.ts` is still mutated in place by the editor, chat, storage and poll modules. Read it with `useBoardState()`; after a mutation call `renderAll()`, or `stateChanged()` when nothing hand-built depends on it. |
| Popovers          | Open and closed state lives in `lib/popovers.ts`, read with `usePopover(name)`. It holds which popover closes which; never set another popover's `hidden`.                                                                           |
| Styling           | Class names from `dashboard/styles/`. No `style` props, except values computed at runtime, such as the lanes' column count.                                                                                                          |
| Lists             | A stable `key` (an id); an index only for lists that never reorder.                                                                                                                                                                  |

## Docs page

The **Docs** button in the top bar opens the Markdown pages in the Alphonse install's `docs/` folder inside the board, so you can read the technical guide and the reference pages without leaving it. The page list sits on the left, the article in the middle, and an "On this page" outline on the right that follows the heading you are reading.

| Part    | Where                                          | What it does                                                                                                                                                                                                                                                                                    |
| ------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Address | `lib/route-format.ts`                          | `#/docs/<page>/<section>`. `#/docs` alone opens `technical-handoff`. Opening a page adds a history entry; moving between sections of the same page does not.                                                                                                                                    |
| Server  | `src/board/server/docs.ts`                     | `GET /api/docs` lists the pages and `GET /api/doc?name=<page>` returns one. Only names in the list are served, and a name must be lowercase letters, digits and hyphens, so a request cannot reach a file outside `docs/`. Both sit behind the same session check as every other `/api/` route. |
| Links   | `docs/links.ts`, `docs/paint.ts`               | Headings get GitHub-style ids, so section links written for GitHub work here too. A link to another page in `docs/` opens in the view; a link to a file that is not a docs page stays as inert text.                                                                                            |
| State   | `docs/store.ts`                                | Whether the view is open and which page and section show. It is a `useSyncExternalStore` store, because the router and the chat read it from outside React.                                                                                                                                     |
| Chat    | `ask/transport.ts`, `src/board/engines/ask.ts` | While the view is open, the chat sends the page name. The server checks it against the list, then tells Alphonse Bot which file the user is reading, so "what does this page say about…" is answered from that file, with its section named.                                                    |

The view is a native React view, not a docs framework such as Fumadocs: the board is one committed `Bun.build` bundle and installed copies have no `node_modules`, so a Next.js site could not ship with it.

## Spacing and layout

`styles/01-base.css` holds the only spacing, radius and type values. Use these tokens instead of pixel values for padding, margins, gaps, radii and font sizes:

| Token                            | Value                                              |
| -------------------------------- | -------------------------------------------------- |
| `--s1` to `--s6`                 | 4, 8, 12, 16, 24 and 32 px                         |
| `--r-ctl`, `--r-card`            | 8 px for controls, 12 px for cards                 |
| `--t1` to `--t6`                 | 11, 12, 14, 16, 20 and 24 px font sizes            |
| `--lift`, `--float`              | shadow of a canvas card, and of a panel or popover |
| `--ctl-h`                        | 32 px, the height of a control                     |
| `--top-h`, `--tabs-h`, `--bar-h` | top bar, file tabs row, board bar                  |

| Rule        | Do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lists       | Board rows, job chips and file rows: `--s1` between rows, `--s2 --s3` inside a row.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Panel       | Each `.sec` pads `--s3 --s4`, with a hairline between sections. `#panel` breaks long paths and hashes inside a word, and an expanded "Needs you" reason scrolls within 40% of the window height, so the action button stays on screen. Rarely used sections (Skills, Stage note) are a native `<details class="sec more">`, closed by default.                                                                                                                                                                                                                                                                                                                                          |
| Rows        | From the top: the top bar (`#top`), the file tabs row (`#edtabs`, shown while a file is open), then the board bar (`#boardbar`: board name and filters) beside the sidebar. The canvas, panel and editor start below `--below-bars`, so nothing overlaps them.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Tables      | `lib/markdown-table.ts` parses Markdown tables and `styles/18-tables.css` styles them for the editor, Docs and the chat. A pipe inside inline code is text. Every row gets one cell per header column: short rows are padded, and extra cells join the last one. A table ends at a blank line or where another block starts, so a last row needs no pipe. The header stays in view: `lib/table-fit.ts` marks a table that fits its column with `.fits`, which pins the header to the page, and any other table scrolls inside a box capped at 70% of the window height (35% in the chat). In the editor a wide table may grow to 1200 px, past the 760 px text column, then it scrolls. |
| Filters     | One segmented control (`.seg`). All three tabs always show; a tab with no jobs is greyed and `aria-disabled` but still focusable. While a file is open none looks selected.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Buttons     | One filled button on screen at a time: the job's call to action. Everything else is `.btn.ghost` or a plain control.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Status dots | `jobStatus()` in `store/state.ts` maps a job to `live`, `warn`, `bad` or `ok`; `.dot.<status>` in `01-base.css` colours it, on the canvas and in every list.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Rail        | The collapsed sidebar (`--side-w: 73px`) centres its 40 px board buttons on the same line as `#side-toggle`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Motion      | Layout transitions apply only under `body.settled`, which `app.ts` adds after the first paint, so the page does not slide on load.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Build

`scripts/build-dashboard.ts` bundles with `Bun.build`, minified, into `dashboard/dist/`, and copies the pinned Mermaid library next to the bundles:

| Entry              | Output                  | Format                                        |
| ------------------ | ----------------------- | --------------------------------------------- |
| `app.ts`           | `dist/app.js`           | ES module, loaded by `index.html`             |
| `mermaid-frame.ts` | `dist/mermaid-frame.js` | Classic script, loaded by `mermaid.html`      |
| `mermaid` package  | `dist/mermaid.js`       | Copy of `mermaid.min.js`, loaded by the frame |

The bundles are committed because an installed Alphonse has no `node_modules`: users clone the repository and run it, and React exists only in a checkout that ran `bun install`. Each bundle's first line carries `source-hash:`, a SHA-256 of the dashboard sources, `dashboard/tsconfig.json` and the bundled React versions (`src/board/server/dashboard-hash.ts`). The release version in `package.json` is not part of it, so a release bump does not make the bundle stale.

| Command                   | Does                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------ |
| `bun run dashboard:build` | Builds and replaces `dist/`. A failed build keeps the last good `dist/`.                         |
| `bun run dashboard:check` | Part of `bun run check`. Fails on a bundling error, or when a bundle's hash is not the sources'. |

The board server rebuilds when the page is served and on each jobs poll, whenever the bundle hash does not match the sources (`src/board/server/dashboard.ts`). It only rebuilds where `node_modules/react` exists, so an installed skill always serves the committed bundles. The server serves the two bundles to the page and `mermaid.js` only to the diagram frame; CSS is served straight from `dashboard/styles/`. `bun run dashboard:check` also fails when `dist/mermaid.js` differs from the installed `mermaid` package, so the committed copy cannot drift from the pinned version.

`.gitattributes` marks `dist/` as generated, so diffs and GitHub reviews skip it. When two branches both change the bundle, resolve the conflict by running `bun run dashboard:build` and committing the result.

## Live reload

There is no separate dev server. Edit a `.ts` or `.tsx` file under `dashboard/` and save: the open board reloads with the change within about two seconds. Each jobs poll (`dashboard/store/poll.ts`, every 2 s) asks the server to rebuild if sources changed, and the server returns the bundle stamp in `X-Dist`. When the stamp changes, the page reloads and restores its layout and open editors from storage. It does not reload while an editor has unsaved text.

Bun's own HMR is not used: it serves pages through `Bun.serve` routes, which bypass the board's session and host checks in `src/board/server/`.

## Open PR/MR button

A job with `pr-body.md` that is not a review job shows an Open PR/MR button under the branch chip (`can_open_pr` in the snapshot). The click is the say-so: the `openpr` action writes `openpr-requested.md` and the board server runs `openPr` (`src/job/repo/open-pr.ts`) itself, with `git` and `gh` or `glab`, so no agent and no harness difference.

1. The body is `pr-body.md` from the `Title:` line to the end of the Tests section, without `STATUS:` lines and the Review notes section. The `Title:` value is the PR/MR title.
2. A dirty worktree is committed with that title (hooks run), then `git push -u origin <branch>`. Never forced. A default branch, a review job or protected paths refuse.
3. The host comes from `git remote get-url origin` (`github` gives `gh`, `gitlab` gives `glab`, anything else is refused). The base is the forge's default branch. An open PR/MR is edited, a merged or closed one is only linked, and none is created as a draft when the round has no passing gate.
4. The link goes in `pr-url.md` (URL, then state), shown as a plain link under the chip; the button then reads Update PR/MR. `job.json` is not touched.

On failure the reason is appended to `openpr-requested.md` and the job shows as an `openpr` row in `JOB queue`; a session fixes the cause and runs `JOB openpr <id>`. Remove the `openpr` entry from `ACTIONS` in `src/job/commands/board.ts` to switch the feature off.
