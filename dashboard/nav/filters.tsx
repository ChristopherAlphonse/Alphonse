import type { KeyboardEvent } from "react";
import { renderAll } from "@/render/canvas.ts";
import { currentView, isFinished, needsHumanCount, state, useBoardState } from "@/store/state.ts";
import type { BoardView, Filter } from "@/store/types.ts";

const STEP_BY_KEY: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };

interface FilterTab {
  id: Filter;
  label: string;
  count: number | null;
  badgeClass: string;
}

function showFilter(boardView: BoardView, filter: Filter): void {
  state.activeEditorKey = null;
  boardView.filter = filter;
  renderAll();
}

const isEmpty = (tab: FilterTab): boolean => tab.count === 0;

export function Filters() {
  const app = useBoardState();
  const boardView = currentView();
  const tabs: FilterTab[] = [
    { id: "all", label: "Pipeline", count: null, badgeClass: "" },
    { id: "needs", label: "Needs you", count: needsHumanCount(boardView), badgeClass: "" },
    {
      id: "done",
      label: boardView.definition.doneLabel,
      count: boardView.jobs.filter(isFinished).length,
      badgeClass: "ok",
    },
  ];
  const editing = app.activeEditorKey !== null;
  const choose = (tab: FilterTab) => {
    if (!isEmpty(tab) || boardView.filter === tab.id) {
      showFilter(boardView, tab.id);
    }
  };
  const moveBetweenTabsWithArrowKeys = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = STEP_BY_KEY[event.key];
    if (step === undefined) {
      return;
    }
    event.preventDefault();
    const from = tabs.findIndex((tab) => tab.id === event.currentTarget.dataset["filter"]);
    const next = tabs[(from + step + tabs.length) % tabs.length];
    if (!next) {
      return;
    }
    if (!isEmpty(next)) {
      showFilter(boardView, next.id);
    }
    document.querySelector<HTMLElement>(`#filters [data-filter="${next.id}"]`)?.focus();
  };
  return tabs.map((tab) => {
    const current = boardView.filter === tab.id;
    const selected = current && !editing;
    return (
      <button
        key={tab.id}
        type="button"
        role="tab"
        aria-selected={selected}
        aria-disabled={isEmpty(tab) ? true : undefined}
        tabIndex={current ? 0 : -1}
        data-filter={tab.id}
        className={`tab${selected ? " on" : ""}${isEmpty(tab) ? " zero" : ""}`}
        onClick={() => choose(tab)}
        onKeyDown={moveBetweenTabsWithArrowKeys}
      >
        {tab.label}
        {tab.count !== null && (
          <span className={`badge ${tab.badgeClass}`}>{String(tab.count)}</span>
        )}
      </button>
    );
  });
}
