import { renderAll } from "@/render/canvas.ts";
import { currentView, isFinished, needsHumanCount, state, useBoardState } from "@/store/state.ts";
import type { Filter } from "@/store/types.ts";

/** Pipeline, Needs you and Done tabs; a tab with nothing in it is hidden. */
export function Filters() {
  const app = useBoardState();
  if (!app.activeBoardId) {
    return null;
  }
  const boardView = currentView();
  const tabs: [Filter, string, number, string][] = [
    ["all", "Pipeline", 0, ""],
    ["needs", "Needs you", needsHumanCount(boardView), ""],
    ["done", boardView.definition.doneLabel, boardView.jobs.filter(isFinished).length, "ok"],
  ];
  return tabs
    .filter(([id, , count]) => id === "all" || count > 0)
    .map(([id, label, count, badgeClass]) => (
      <button
        key={id}
        type="button"
        className={`tab${boardView.filter === id ? " on" : ""}`}
        onClick={() => {
          state.activeEditorKey = null;
          boardView.filter = id;
          renderAll();
        }}
      >
        {label}
        {count > 0 && <span className={`badge ${badgeClass}`}>{String(count)}</span>}
      </button>
    ));
}
