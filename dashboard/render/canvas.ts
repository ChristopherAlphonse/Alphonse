import { flushSync } from "react-dom";
import { drawWires } from "@/board/wires.ts";
import { requireElement } from "@/lib/dom.ts";
import { renderTabs } from "@/render/nav.ts";
import { fitScale } from "@/board/canvas/fit-scale.ts";
import { currentView, state, stateChanged } from "@/store/state.ts";

export function renderAll(): void {
  flushSync(stateChanged);
  renderTabs();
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
  state.currentScale =
    boardView.zoomOverride ??
    fitScale(
      { width: canvas.clientWidth, height: canvas.clientHeight },
      { width: contentWidth, height: contentHeight },
    );
  rows.style.transform = `scale(${state.currentScale})`;
  requireElement("stage").style.width = `${contentWidth * state.currentScale}px`;
  requireElement("stage").style.height = `${contentHeight * state.currentScale}px`;
  drawWires(requireElement("wires"), lanes, state.currentScale);
}
