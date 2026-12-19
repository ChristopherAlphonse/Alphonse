import { useSyncExternalStore } from "react";
import { DOCS_HOME } from "@/lib/route-format.ts";
import type { DocTarget } from "@/docs/links.ts";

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

export function onDocsChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const docsState = (): DocsState => current;

export const docs = {
  show: (target: Partial<DocTarget> = {}) =>
    update({ open: true, doc: target.doc || current.doc, section: target.section ?? "" }),
  close: () => update({ ...current, open: false, section: "" }),
  toggle: () => (current.open ? docs.close() : docs.show({ doc: current.doc })),
};

export function useDocs(): DocsState {
  return useSyncExternalStore(onDocsChange, docsState);
}
