import { createRoot } from "react-dom/client";
import { requireButton, requireElement } from "@/lib/dom.ts";
import { SettingsPopover } from "@/nav/settings-popover.tsx";

export function initSettings(): void {
  const popover = requireElement("settings-pop");
  createRoot(popover).render(
    <SettingsPopover button={requireButton("settings-btn")} popover={popover} />,
  );
}
