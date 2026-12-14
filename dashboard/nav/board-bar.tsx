import { BoardIcon } from "@/components/board-icon.tsx";
import { Filters } from "@/nav/filters.tsx";
import { postAction } from "@/render/actions.ts";
import { currentView, isFinished, useBoardState } from "@/store/state.ts";

export function BoardBar() {
  const app = useBoardState();
  if (!app.activeBoardId) {
    return null;
  }
  const { definition, jobs } = currentView();
  const finished = jobs.filter(isFinished).length;
  return (
    <>
      <BoardIcon boardId={definition.id} />
      <h1 className="boardname" title={definition.blurb}>
        {definition.label}
      </h1>
      <div id="filters" className="seg" role="tablist" aria-label="Show jobs">
        <Filters />
      </div>
      {finished > 0 && (
        <button
          type="button"
          className="btn ghost small archive-finished"
          title="Moves ready and rejected jobs to .planning/alphonse/archive; their branches are kept"
          onClick={() => void postAction("archivefinished", {})}
        >
          {`Archive ${finished} finished`}
        </button>
      )}
    </>
  );
}
