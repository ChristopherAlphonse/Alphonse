import { createRoot } from "react-dom/client";
import { RunsPopover } from "@/board/runs/runs-popover.tsx";
import { requireElement } from "@/lib/dom.ts";

export function initRuns(): void {
  const popover = requireElement("runs-pop");
  createRoot(popover).render(<RunsPopover button={requireElement("runs-btn")} popover={popover} />);
}
