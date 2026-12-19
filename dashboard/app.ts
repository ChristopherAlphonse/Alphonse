import { initAsk } from "@/ask/index.tsx";
import { ask } from "@/ask/store.ts";
import { restoreChat } from "@/ask/transport.ts";
import { BOARD_DEFINITIONS } from "@/board/boards.ts";
import { requireElement } from "@/lib/dom.ts";
import { parseBoards, parseEngines, request } from "@/store/payloads.ts";
import { pollBoard, pollLoop } from "@/store/poll.ts";
import { applyScale, renderAll } from "@/render/canvas.ts";
import { openFileEditor, setEdside } from "@/render/file.ts";
import { focusEditor, openBoard, setSidebarCollapsed } from "@/render/nav.ts";
import { popovers } from "@/lib/popovers.ts";
import { installRouting } from "@/lib/router.ts";
import { readEditors, restoreLayout } from "@/store/storage.ts";
import { currentView, MIN_ZOOM, state } from "@/store/state.ts";
import { initSync } from "@/sync/index.tsx";
import { initWorktrees } from "@/board/worktrees/index.tsx";
import { initRuns } from "@/board/runs/index.tsx";
import { initSettings } from "@/nav/settings.tsx";
import { initDocs } from "@/docs/index.tsx";
import { docs } from "@/docs/store.ts";
import { applyTheme } from "@/store/theme.ts";
import { mountBoardViews } from "@/views.tsx";

const MAX_ZOOM = 2;
const ZOOM_STEP = 1.2;
const NARROW_MAX_WIDTH_PX = 800;
const NARROW = window.matchMedia(`(max-width: ${NARROW_MAX_WIDTH_PX}px)`);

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

requireElement("home-btn").onclick = () => {
  popovers.closeRuns();
  docs.close();
  state.activeEditorKey = null;
  if (state.activeBoardId) {
    currentView().openId = null;
  }
  renderAll();
};
requireElement("edside-toggle").onclick = () => {
  setEdside(!document.body.classList.contains("edside"));
  applyScale();
};
requireElement("side-toggle").onclick = () => {
  setSidebarCollapsed(!state.sidebarCollapsed);
};

const canvas = requireElement("canvas");
canvas.ondragover = (event) => {
  event.preventDefault();
  canvas.classList.add("over");
};
canvas.ondragleave = () => canvas.classList.remove("over");
canvas.ondrop = (event) => {
  event.preventDefault();
  canvas.classList.remove("over");
  document.body.classList.remove("dragging");
  const boardId = event.dataTransfer?.getData("text/plain") ?? "";
  if (state.viewsByBoardId.has(boardId)) {
    openBoard(boardId);
  }
};

function enableTransitionsAfterFirstPaint(): void {
  requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add("settled")));
}

applyTheme();

async function start(): Promise<void> {
  mountBoardViews();
  initAsk();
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
  const [firstBoardId = null] = state.boardOrder;
  state.activeBoardId =
    savedLayout && state.viewsByBoardId.has(savedLayout.active) ? savedLayout.active : firstBoardId;
  document.body.classList.add("with-panel");
  setSidebarCollapsed(savedLayout?.sideCollapsed ?? true);
  setEdside(savedLayout?.edside ?? NARROW.matches);
  void restoreChat();
  try {
    const response = await request("/api/engines");
    if (!response.ok) {
      throw new Error(`status ${response.status}`);
    }
    const modelsByEngine = parseEngines((await response.json()) as unknown);
    ask.setEngines(Object.keys(modelsByEngine), modelsByEngine);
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
  enableTransitionsAfterFirstPaint();
  initSync();
  initWorktrees();
  initRuns();
  initSettings();
  initDocs();
  await installRouting();
  pollLoop();
}

void start();
