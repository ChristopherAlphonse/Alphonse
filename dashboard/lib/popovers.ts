import { useSyncExternalStore } from "react";
import { requireElement } from "@/lib/dom.ts";

export type PopoverName = "runs" | "worktrees" | "sync";
type OpenState = Record<PopoverName, boolean>;

let open: OpenState = { runs: false, worktrees: false, sync: false };
const listeners = new Set<() => void>();

function update(next: Partial<OpenState>): void {
  open = { ...open, ...next };
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Sessions closes the other two when it opens; Worktrees and Sync close only each other.
export const popovers = {
  toggleRuns: () =>
    update(open.runs ? { runs: false } : { runs: true, worktrees: false, sync: false }),
  closeRuns: () => update({ runs: false }),
  toggleWorktrees: () => update({ worktrees: !open.worktrees, sync: false }),
  toggleSync: () => update({ sync: !open.sync, worktrees: false }),
  openSync: () => update({ sync: true, worktrees: false }),
};

export const isOpen = (name: PopoverName): boolean => open[name];

export function usePopover(name: PopoverName): boolean {
  return useSyncExternalStore(subscribe, () => isOpen(name));
}

/** Escape closes every popover; a click outside Sync and Worktrees closes those two. */
export function installPopoverDismiss(): void {
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      update({ runs: false, worktrees: false, sync: false });
    }
  });
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Node)) {
      return;
    }
    const inside = ["sync-pop", "wt-pop", "sync-btn", "wt-btn"].some((id) =>
      requireElement(id).contains(target),
    );
    if (!inside) {
      update({ worktrees: false, sync: false });
    }
  });
}
