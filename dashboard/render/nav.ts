import { BOARD_DEFINITIONS } from "/static/board/boards.js";
import { createButton, createElement, requireElement } from "/static/lib/dom.js";
import { persistEditors, saveLayout } from "/static/store/storage.js";
import {
  currentView,
  isFinished,
  needsHumanCount,
  state,
  type TabbedEditor,
} from "/static/store/state.js";
import type { Filter } from "/static/store/types.js";
import { PAGE_CHANGED_TEXT, STALE_BOARD_TEXT } from "/static/render/actions.js";
import { applyScale, renderAll } from "/static/render/canvas.js";

export function boardIcon(boardId: string): HTMLElement {
  const icon = createElement("span", "bico");
  icon.innerHTML = BOARD_DEFINITIONS[boardId]?.icon ?? "";
  return icon;
}

export function renderSidebar(): void {
  const list = requireElement("boardlist");
  list.replaceChildren(
    ...state.boardOrder.map((boardId) => {
      const boardView = state.viewsByBoardId.get(boardId);
      if (!boardView) {
        return createElement("span");
      }
      const rowButton = createElement(
        "button",
        `boardrow${boardId === state.activeBoardId ? " on" : ""}${state.openBoardIds.includes(boardId) ? " open" : ""}`,
      );
      rowButton.type = "button";
      rowButton.draggable = true;
      rowButton.dataset["board"] = boardId;
      rowButton.title = `${boardView.definition.label}: ${boardView.definition.blurb}`;
      const labelBox = createElement("span", "btext");
      labelBox.append(
        createElement("b", "", boardView.definition.label),
        createElement("small", "", boardView.definition.blurb),
      );
      rowButton.append(boardIcon(boardId), labelBox);
      const waitingJobCount = needsHumanCount(boardView);
      if (waitingJobCount) {
        rowButton.append(createElement("span", "badge", String(waitingJobCount)));
      }
      rowButton.onclick = () => openBoard(boardId);
      rowButton.ondragstart = (event) => dragStart(event, boardId);
      rowButton.ondragend = dragEnd;
      rowButton.ondragover = (event) => event.preventDefault();
      rowButton.ondrop = (event) => {
        event.preventDefault();
        const fromBoardId = event.dataTransfer?.getData("text/plain") ?? "";
        if (fromBoardId && fromBoardId !== boardId && state.viewsByBoardId.has(fromBoardId)) {
          state.boardOrder = state.boardOrder.filter((id) => id !== fromBoardId);
          state.boardOrder.splice(state.boardOrder.indexOf(boardId), 0, fromBoardId);
          saveLayout();
          renderSidebar();
        }
      };
      return rowButton;
    }),
  );
}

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

function renderEditorTab(key: string, handle: TabbedEditor): HTMLElement {
  const tab = createElement("div", `btab etab${key === state.activeEditorKey ? " on" : ""}`);
  tab.title = `Editing ${handle.fileName}`;
  tab.append(createElement("span", "ename", handle.fileName));
  if (handle.dirty()) {
    tab.append(createElement("span", "edot"));
  }
  const closeButton = createButton("×", "tabx", () => handle.requestClose());
  closeButton.setAttribute("aria-label", `Close ${handle.fileName}`);
  closeButton.onclick = (event) => {
    event.stopPropagation();
    focusEditor(key);
    handle.requestClose();
  };
  tab.append(closeButton);
  tab.onclick = () => focusEditor(key);
  return tab;
}

export function renderTabs(): void {
  const strip = requireElement("boardtabs");
  strip.replaceChildren(
    ...[...state.editorsByKey].map(([key, handle]) => renderEditorTab(key, handle)),
  );
  for (const [key, handle] of state.editorsByKey) {
    if (key === state.activeEditorKey) {
      continue;
    }
    handle.hide();
  }
  const boardView = currentView();
  const finishedJobCount = boardView.jobs.filter(isFinished).length;
  const filterDefinitions: [Filter, string, number, string][] = [
    ["all", "Pipeline", 0, ""],
    ["needs", "Needs you", needsHumanCount(boardView), ""],
    ["done", boardView.definition.doneLabel, finishedJobCount, "ok"],
  ];
  const shownFilters = filterDefinitions.filter(([id, , count]) => id === "all" || count > 0);
  requireElement("filters").replaceChildren(
    ...shownFilters.map(([id, label, count, className]) => {
      const filterButton = createButton(label, `tab${boardView.filter === id ? " on" : ""}`, () => {
        state.activeEditorKey = null;
        boardView.filter = id;
        renderAll();
      });
      if (count) {
        filterButton.append(createElement("span", `badge ${className}`, String(count)));
      }
      return filterButton;
    }),
  );
  let metaText = "";
  if (state.pageChanged) {
    metaText = PAGE_CHANGED_TEXT;
  } else if (state.boardIsStale) {
    metaText = STALE_BOARD_TEXT;
  } else if (state.actionRefusal) {
    metaText = state.actionRefusal;
  }
  requireElement("meta").textContent = metaText;
  updateFaviconAndTitle();
}

export function focusEditor(key: string): void {
  const handle = state.editorsByKey.get(key);
  if (!handle) {
    return;
  }
  state.activeEditorKey = key;
  renderTabs();
  handle.show();
  persistEditors();
}

// The server puts the repo name in the brand, so the tab title can reuse it.
const projectName = document.querySelector(".brand b")?.textContent || "Alphonse";

function updateFaviconAndTitle(): void {
  const waitingJobCount = [...state.viewsByBoardId.values()].reduce(
    (total, boardView) => total + needsHumanCount(boardView),
    0,
  );
  const faviconHref = `/favicon-${state.activeBoardId || "alphonse"}.svg?dot=${waitingJobCount ? 1 : 0}`;
  const faviconLink = document.getElementById("favicon");
  if (faviconLink && faviconLink.getAttribute("href") !== faviconHref) {
    faviconLink.setAttribute("href", faviconHref);
  }
  document.title = `${waitingJobCount ? `(${waitingJobCount}) ` : ""}${projectName}${state.activeBoardId ? ` · ${currentView().definition.label}` : ""}`;
}
