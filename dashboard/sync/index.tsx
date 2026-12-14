import { createRoot } from "react-dom/client";
import { requireButton, requireElement } from "@/lib/dom.ts";
import { installPopoverDismiss } from "@/lib/popovers.ts";
import { SyncPopover } from "@/sync/sync-popover.tsx";

export function initSync(): void {
  installPopoverDismiss();
  const popover = requireElement("sync-pop");
  createRoot(popover).render(<SyncPopover button={requireButton("sync-btn")} popover={popover} />);
}
