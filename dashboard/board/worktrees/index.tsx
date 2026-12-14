import { createRoot } from "react-dom/client";
import { WorktreesPopover } from "@/board/worktrees/worktrees-popover.tsx";
import { requireElement } from "@/lib/dom.ts";

export function initWorktrees(): void {
  const popover = requireElement("wt-pop");
  createRoot(popover).render(
    <WorktreesPopover button={requireElement("wt-btn")} popover={popover} />,
  );
}
