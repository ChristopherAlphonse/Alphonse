import { useSyncExternalStore } from "react";
import { requireElement } from "@/lib/dom.ts";

export type PopoverName = "runs" | "worktrees" | "sync" | "settings" | "compact";
type OpenState = Record<PopoverName, boolean>;

const ALL_CLOSED: OpenState = {
  runs: false,
  worktrees: false,
  sync: false,
  settings: false,
  compact: false,
};
let open: OpenState = ALL_CLOSED;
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
  toggleWorktrees: () => update({ worktrees: !open.worktrees, sync: false, compact: false }),
  toggleSync: () => update({ sync: !open.sync, worktrees: false, compact: false }),
  toggleSettings: () => update({ settings: !open.settings }),
  toggleCompact: () => update({ compact: !open.compact, worktrees: false, sync: false }),
  openSync: () => update({ sync: true, worktrees: false, compact: false }),
};

export const isOpen = (name: PopoverName): boolean => open[name];

export function usePopover(name: PopoverName): boolean {
  return useSyncExternalStore(onPopoverChange, () => isOpen(name));
}

export function installPopoverDismiss(): void {
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      update(ALL_CLOSED);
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
    if (!within(["compact-pop", "compact-btn"])) {
      update({ compact: false });
    }
  });
}

export function showPopover(popover: HTMLElement, button: HTMLElement, shown: boolean): void {
  if (!shown && popover.contains(document.activeElement)) {
    button.focus();
  }
  popover.hidden = !shown;
}
