import { useSyncExternalStore } from "react";
import { requireElement } from "@/lib/dom.ts";

export type PopoverName = "runs" | "worktrees" | "sync" | "settings";
type OpenState = Record<PopoverName, boolean>;

let open: OpenState = { runs: false, worktrees: false, sync: false, settings: false };
const listeners = new Set<() => void>();

function update(next: Partial<OpenState>): void {
  open = { ...open, ...next };
  for (const listener of listeners) {
    listener();
  }
}

export function onPopoverChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const popovers = {
  toggleRuns: () =>
    update(open.runs ? { runs: false } : { runs: true, worktrees: false, sync: false }),
  closeRuns: () => update({ runs: false }),
  showRuns: (shown: boolean) =>
    update(shown ? { runs: true, worktrees: false, sync: false } : { runs: false }),
  toggleWorktrees: () => update({ worktrees: !open.worktrees, sync: false }),
  toggleSync: () => update({ sync: !open.sync, worktrees: false }),
  toggleSettings: () => update({ settings: !open.settings }),
  openSync: () => update({ sync: true, worktrees: false }),
};

export const isOpen = (name: PopoverName): boolean => open[name];

export function usePopover(name: PopoverName): boolean {
  return useSyncExternalStore(onPopoverChange, () => isOpen(name));
}

export function installPopoverDismiss(): void {
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      update({ runs: false, worktrees: false, sync: false, settings: false });
    }
  });
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Node) || !target.isConnected) {
      return;
    }
    const within = (ids: string[]) => ids.some((id) => requireElement(id).contains(target));
    if (!within(["sync-pop", "wt-pop", "sync-btn", "wt-btn"])) {
      update({ worktrees: false, sync: false });
    }
    if (!within(["runs-pop", "runs-btn"])) {
      update({ runs: false });
    }
    if (!within(["settings-pop", "settings-btn"])) {
      update({ settings: false });
    }
  });
}

export function showPopover(popover: HTMLElement, button: HTMLElement, shown: boolean): void {
  if (!shown && popover.contains(document.activeElement)) {
    button.focus();
  }
  popover.hidden = !shown;
}
