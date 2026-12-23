import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { AskBar } from "@/ask/ask-bar.tsx";
import { CompactPopover } from "@/ask/compact-popover.tsx";
import { requireButton, requireElement } from "@/lib/dom.ts";

export function initAsk(): void {
  const root = createRoot(requireElement("ask"));
  flushSync(() => root.render(<AskBar />));
  const popover = requireElement("compact-pop");
  createRoot(popover).render(
    <CompactPopover button={requireButton("compact-btn")} popover={popover} />,
  );
}
