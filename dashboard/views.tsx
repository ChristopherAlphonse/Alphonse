import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Lanes } from "@/board/canvas/lanes.tsx";
import { requireElement } from "@/lib/dom.ts";
import { BoardList } from "@/nav/board-list.tsx";
import { Filters } from "@/nav/filters.tsx";
import { Panel } from "@/panel/panel.tsx";

/** Mounts the board's React views. Synchronous, so the first renderAll() finds them in place. */
export function mountBoardViews(): void {
  const mounts: [string, ReactNode][] = [
    ["lanes", <Lanes />],
    ["panel", <Panel />],
    ["boardlist", <BoardList />],
    ["filters", <Filters />],
  ];
  for (const [id, view] of mounts) {
    const root = createRoot(requireElement(id));
    flushSync(() => root.render(view));
  }
}
