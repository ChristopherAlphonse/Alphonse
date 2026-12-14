import { flushSync } from "react-dom";
import { requireElement } from "@/lib/dom.ts";
import { persistEditors, saveLayout } from "@/store/storage.ts";
import { state, stateChanged } from "@/store/state.ts";
import { applyScale, renderAll } from "@/render/canvas.ts";

export function setSidebarCollapsed(collapsed: boolean): void {
  state.sidebarCollapsed = collapsed;
  document.body.classList.toggle("side-collapsed", collapsed);
  requireElement("side-toggle").setAttribute("aria-expanded", String(!collapsed));
  saveLayout();
  applyScale();
}

export function dragStart(event: DragEvent, boardId: string): void {
  event.dataTransfer?.setData("text/plain", boardId);
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
  }
  document.body.classList.add("dragging");
  if (event.target instanceof HTMLElement) {
    event.target.classList.add("drag");
  }
}

export function dragEnd(event: DragEvent): void {
  document.body.classList.remove("dragging");
  if (event.target instanceof HTMLElement) {
    event.target.classList.remove("drag");
  }
}

export function openBoard(boardId: string): void {
  if (!state.viewsByBoardId.has(boardId)) {
    return;
  }
  state.activeBoardId = boardId;
  state.activeEditorKey = null;
  saveLayout();
  renderAll();
}

export function renderTabs(): void {
  stateChanged();
}

export function focusEditor(key: string): void {
  const handle = state.editorsByKey.get(key);
  if (!handle) {
    return;
  }
  state.activeEditorKey = key;
  flushSync(stateChanged);
  handle.show();
  persistEditors();
}
