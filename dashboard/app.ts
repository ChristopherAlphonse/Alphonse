import { setAvailableEngines, showComposer } from "/static/ask/engine.js";
import { restoreChat } from "/static/ask/chat.js";
import { initializeAsk } from "/static/ask/events.js";
import { BOARD_DEFINITIONS } from "/static/board/boards.js";
import { requireElement } from "/static/lib/dom.js";
import { parseBoards, parseEngines, request } from "/static/store/payloads.js";
import { pollBoard, pollLoop } from "/static/store/poll.js";
import { applyScale, renderAll } from "/static/render/canvas.js";
import { leaveEditorIfOpen, openFileEditor, setEdside } from "/static/render/file.js";
import { dropOnTabs, focusEditor, openBoard, setSidebarCollapsed } from "/static/render/nav.js";
import { readEditors, restoreLayout } from "/static/store/storage.js";
import { currentView, MIN_ZOOM, state } from "/static/store/state.js";
import { initSync } from "/static/store/sync.js";
import { initWorktrees } from "/static/board/worktrees.js";
import { initRuns } from "/static/board/runs.js";

const MAX_ZOOM = 2;
const ZOOM_STEP = 1.2;

requireElement("zoom-in").onclick = () => {
  currentView().zoomOverride = Math.min(MAX_ZOOM, state.currentScale * ZOOM_STEP);
  applyScale();
};
requireElement("zoom-out").onclick = () => {
  currentView().zoomOverride = Math.max(MIN_ZOOM, state.currentScale / ZOOM_STEP);
  applyScale();
};
requireElement("zoom-fit").onclick = () => {
  currentView().zoomOverride = null;
  applyScale();
};

requireElement("edside-toggle").onclick = () => {
  setEdside(!document.body.classList.contains("edside"));
  applyScale();
};
requireElement("side-toggle").onclick = () => {
  if (!leaveEditorIfOpen()) {
    setSidebarCollapsed(!state.sidebarCollapsed);
  }
};

for (const zone of [requireElement("boardtabs"), requireElement("canvas")]) {
  zone.ondragover = (event) => {
    event.preventDefault();
    zone.classList.add("over");
  };
  zone.ondragleave = () => zone.classList.remove("over");
  zone.ondrop = (event) => {
    zone.classList.remove("over");
    document.body.classList.remove("dragging");
    if (zone.id === "canvas") {
      event.preventDefault();
      const boardId = event.dataTransfer?.getData("text/plain") ?? "";
      if (state.viewsByBoardId.has(boardId)) {
        openBoard(boardId);
      }
    } else {
      dropOnTabs(event);
    }
  };
}

window.addEventListener("resize", applyScale);

async function start(): Promise<void> {
  initializeAsk({
    request,
    getView: currentView,
    viewsByBoardId: state.viewsByBoardId,
    pollBoard,
  });
  try {
    const response = await request("/api/boards");
    if (!response.ok) {
      throw new Error(`status ${response.status}`);
    }
    const boards = parseBoards((await response.json()) as unknown);
    for (const board of boards) {
      const definition = BOARD_DEFINITIONS[board.id];
      if (!definition) {
        continue;
      }
      state.viewsByBoardId.set(board.id, {
        definition: { ...definition, id: board.id, label: board.label },
        jobs: [],
        openId: null,
        filter: "all",
        zoomOverride: null,
        payloadSignature: "",
        session: "",
        builtInStages: definition.stages,
        proposal: null,
      });
    }
  } catch {
    requireElement("meta").textContent = "offline, retrying";
  }
  const savedLayout = restoreLayout();
  state.boardOrder = [
    ...(savedLayout?.order ?? []).filter((id) => state.viewsByBoardId.has(id)),
    ...[...state.viewsByBoardId.keys()].filter((id) => !savedLayout?.order.includes(id)),
  ];
  state.openBoardIds = (savedLayout?.openTabs ?? []).filter((id) => state.viewsByBoardId.has(id));
  const [firstBoardId] = state.boardOrder;
  if (!state.openBoardIds.length && firstBoardId !== undefined) {
    state.openBoardIds = [firstBoardId];
  }
  const [firstOpenBoardId = null] = state.openBoardIds;
  state.activeBoardId =
    savedLayout && state.openBoardIds.includes(savedLayout.active)
      ? savedLayout.active
      : firstOpenBoardId;
  document.body.classList.add("with-panel");
  setSidebarCollapsed(savedLayout?.sideCollapsed ?? true);
  setEdside(savedLayout?.edside ?? true);
  showComposer();
  void restoreChat();
  try {
    const response = await request("/api/engines");
    if (!response.ok) {
      throw new Error(`status ${response.status}`);
    }
    const modelsByEngine = parseEngines((await response.json()) as unknown);
    setAvailableEngines(Object.keys(modelsByEngine), modelsByEngine);
  } catch {
    // no engine buttons until the server lists one
  }
  if (state.activeBoardId) {
    await Promise.all([...state.viewsByBoardId.keys()].map(pollBoard));
    renderAll();
    const savedEditors = readEditors();
    for (const saved of savedEditors.open) {
      if (state.viewsByBoardId.has(saved.boardId)) {
        // oxlint-disable-next-line no-await-in-loop -- one at a time keeps the tabs in their saved order
        await openFileEditor(saved.fileName, saved);
      }
    }
    if (savedEditors.active && state.editorsByKey.has(savedEditors.active)) {
      focusEditor(savedEditors.active);
    } else {
      renderAll();
    }
  }
  initSync();
  initWorktrees();
  initRuns();
  pollLoop();
}

void start();
