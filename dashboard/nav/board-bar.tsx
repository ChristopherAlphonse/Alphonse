import { BoardIcon } from "@/components/board-icon.tsx";
import { Filters } from "@/nav/filters.tsx";
import { currentView, useBoardState } from "@/store/state.ts";

export function BoardBar() {
  const app = useBoardState();
  if (!app.activeBoardId) {
    return null;
  }
  const { definition } = currentView();
  return (
    <>
      <BoardIcon boardId={definition.id} />
      <h1 className="boardname" title={definition.blurb}>
        {definition.label}
      </h1>
      <div id="filters" className="seg" role="tablist" aria-label="Show jobs">
        <Filters />
      </div>
    </>
  );
}
