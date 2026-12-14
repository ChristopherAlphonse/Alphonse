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
  requireElement("boardtabs").classList.remove("over");
}

function dropTabIndex(clientX: number): number {
  const tabs = [...requireElement("boardtabs").querySelectorAll<HTMLElement>(".btab")];
  const index = tabs.findIndex(
    (tab) => clientX < tab.getBoundingClientRect().left + tab.offsetWidth / 2,
  );
  return index < 0 ? tabs.length : index;
}

export function dropOnTabs(event: DragEvent): void {
  event.preventDefault();
  document.body.classList.remove("dragging");
  const boardId = event.dataTransfer?.getData("text/plain") ?? "";
  if (!state.viewsByBoardId.has(boardId)) {
    return;
  }
  const targetIndex = dropTabIndex(event.clientX);
  const previousIndex = state.openBoardIds.indexOf(boardId);
  state.openBoardIds = state.openBoardIds.filter((id) => id !== boardId);
  state.openBoardIds.splice(
    previousIndex >= 0 && previousIndex < targetIndex ? targetIndex - 1 : targetIndex,
    0,
    boardId,
  );
  state.activeBoardId = boardId;
  state.activeEditorKey = null;
  saveLayout();
  renderAll();
}

export function openBoard(boardId: string): void {
  if (!state.viewsByBoardId.has(boardId)) {
    return;
  }
  if (!state.openBoardIds.includes(boardId)) {
    state.openBoardIds.push(boardId);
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
