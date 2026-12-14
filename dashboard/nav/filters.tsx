import type { KeyboardEvent } from "react";
import { renderAll } from "@/render/canvas.ts";
import { currentView, isFinished, needsHumanCount, state, useBoardState } from "@/store/state.ts";
import type { BoardView, Filter } from "@/store/types.ts";

const STEP_BY_KEY: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };

function showFilter(boardView: BoardView, filter: Filter): void {
  state.activeEditorKey = null;
  boardView.filter = filter;
  renderAll();
}

export function Filters() {
  const app = useBoardState();
  if (!app.activeBoardId) {
    return null;
  }
  const boardView = currentView();
  const tabs = (
    [
      ["all", "Pipeline", 0, ""],
      ["needs", "Needs you", needsHumanCount(boardView), ""],
      ["done", boardView.definition.doneLabel, boardView.jobs.filter(isFinished).length, "ok"],
    ] satisfies [Filter, string, number, string][]
  ).filter(([id, , count]) => id === "all" || count > 0);
  const ids = tabs.map(([id]) => id);
  const moveBetweenTabsWithArrowKeys = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = STEP_BY_KEY[event.key];
    if (step === undefined) {
      return;
    }
    event.preventDefault();
    const next = ids[(ids.indexOf(boardView.filter) + step + ids.length) % ids.length] ?? "all";
    showFilter(boardView, next);
    document.querySelector<HTMLElement>(`#filters [data-filter="${next}"]`)?.focus();
  };
  return tabs.map(([id, label, count, badgeClass]) => {
    const selected = boardView.filter === id;
    return (
      <button
        key={id}
        type="button"
        role="tab"
        aria-selected={selected}
        tabIndex={selected ? 0 : -1}
        data-filter={id}
        className={`tab${selected ? " on" : ""}`}
        onClick={() => showFilter(boardView, id)}
        onKeyDown={moveBetweenTabsWithArrowKeys}
      >
        {label}
        {count > 0 && <span className={`badge ${badgeClass}`}>{String(count)}</span>}
      </button>
    );
  });
}
