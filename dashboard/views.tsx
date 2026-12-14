import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Lanes } from "@/board/canvas/lanes.tsx";
import { requireElement } from "@/lib/dom.ts";
import { BoardBar } from "@/nav/board-bar.tsx";
import { BoardList } from "@/nav/board-list.tsx";
import { EditorTabs } from "@/nav/editor-tabs.tsx";
import { PageStatus } from "@/nav/page-status.tsx";
import { Panel } from "@/panel/panel.tsx";

export function mountBoardViews(): void {
  const mounts: [string, ReactNode][] = [
    ["lanes", <Lanes />],
    ["panel", <Panel />],
    ["boardlist", <BoardList />],
    [
      "boardbar",
      <>
        <BoardBar />
        <PageStatus />
      </>,
    ],
    ["edtabs", <EditorTabs />],
  ];
  for (const [id, view] of mounts) {
    const root = createRoot(requireElement(id));
    flushSync(() => root.render(view));
  }
}
