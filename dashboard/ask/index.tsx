import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { AskBar } from "@/ask/ask-bar.tsx";
import { requireButton, requireElement } from "@/lib/dom.ts";

export function initAsk(): void {
  const root = createRoot(requireElement("ask"));
  flushSync(() => root.render(<AskBar compactButton={requireButton("compact-btn")} />));
}
