import { createRoot } from "react-dom/client";
import { DocsView } from "@/docs/docs-view.tsx";
import { docs, docsState, onDocsChange } from "@/docs/store.ts";
import { requireButton, requireElement } from "@/lib/dom.ts";

export function initDocs(): void {
  const button = requireButton("docs-btn");
  button.onclick = () => docs.toggle();
  const syncButton = () => button.setAttribute("aria-pressed", String(docsState().open));
  onDocsChange(syncButton);
  syncButton();
  createRoot(requireElement("docs")).render(<DocsView />);
}
