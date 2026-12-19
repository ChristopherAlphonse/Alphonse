import { useSyncExternalStore } from "react";
import { DOCS_HOME } from "@/lib/route-format.ts";
import type { DocTarget } from "@/docs/links.ts";

/** What the Docs view shows: closed, or a page and the heading to scroll to. */
export type DocsState = { open: boolean } & DocTarget;

let current: DocsState = { open: false, doc: DOCS_HOME, section: "" };
const listeners = new Set<() => void>();

function update(next: DocsState): void {
  const isSame =
    next.open === current.open && next.doc === current.doc && next.section === current.section;
  if (isSame) {
    return;
  }
  current = next;
  for (const listener of listeners) {
    listener();
  }
}

/** Subscribes to Docs view changes; returns the unsubscribe function. */
export function onDocsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The Docs view's state, read outside React by the router and the chat. */
export const docsState = (): DocsState => current;

/**
 * Opens and closes the Docs view. Shared across React roots and the router, so it is
 * an external store read with {@link useDocs}.
 */
export const docs = {
  show: (target: Partial<DocTarget> = {}) =>
    update({ open: true, doc: target.doc || current.doc, section: target.section ?? "" }),
  close: () => update({ ...current, open: false, section: "" }),
  toggle: () => (current.open ? docs.close() : docs.show({ doc: current.doc })),
};

export function useDocs(): DocsState {
  return useSyncExternalStore(onDocsChange, docsState);
}
