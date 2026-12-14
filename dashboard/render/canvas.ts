import { flushSync } from "react-dom";
import { showEngine } from "@/ask/engine.ts";
import { drawWires } from "@/board/wires.ts";
import { requireElement } from "@/lib/dom.ts";
import { renderTabs } from "@/render/nav.ts";
import { currentView, MIN_ZOOM, state, stateChanged } from "@/store/state.ts";

const CANVAS_HORIZONTAL_PADDING = 56;

const CANVAS_VERTICAL_PADDING = 200;

/** Redraws everything from `state`: the React views first, then what is still hand-built. */
export function renderAll(): void {
  // Synchronous so that applyScale below measures the lanes React just drew.
  flushSync(stateChanged);
  renderTabs();
  showEngine();
  for (const editor of state.editorsByKey.values()) {
    editor.refresh();
  }
  applyScale();
}

export function applyScale(): void {
  if (!state.activeBoardId) {
    return;
  }
  const boardView = currentView();
  const lanes = requireElement("lanes");
  const canvas = requireElement("canvas");
  const rows = requireElement("rows");
  rows.style.transform = "none";
  const contentWidth = lanes.offsetWidth;
  const contentHeight = lanes.offsetHeight;
  const fitScale = Math.min(
    1,
    (canvas.clientWidth - CANVAS_HORIZONTAL_PADDING) / contentWidth,
    (canvas.clientHeight - CANVAS_VERTICAL_PADDING) / contentHeight,
  );
  state.currentScale = boardView.zoomOverride ?? Math.max(MIN_ZOOM, fitScale);
  rows.style.transform = `scale(${state.currentScale})`;
  requireElement("stage").style.width = `${contentWidth * state.currentScale}px`;
  requireElement("stage").style.height = `${contentHeight * state.currentScale}px`;
  drawWires(requireElement("wires"), lanes, state.currentScale);
}
