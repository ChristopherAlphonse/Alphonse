import { BoardIcon } from "@/components/board-icon.tsx";
import { dragEnd, dragStart, openBoard } from "@/render/nav.ts";
import { saveLayout } from "@/store/storage.ts";
import { needsHumanCount, state, stateChanged, useBoardState } from "@/store/state.ts";

function moveBoard(fromBoardId: string, beforeBoardId: string): void {
  state.boardOrder = state.boardOrder.filter((id) => id !== fromBoardId);
  state.boardOrder.splice(state.boardOrder.indexOf(beforeBoardId), 0, fromBoardId);
  saveLayout();
  stateChanged();
}

/** The boards in the side bar, in the order the user dragged them into. */
export function BoardList() {
  const app = useBoardState();
  return app.boardOrder.map((boardId) => {
    const boardView = app.viewsByBoardId.get(boardId);
    if (!boardView) {
      return <span key={boardId} />;
    }
    const { definition } = boardView;
    const waiting = needsHumanCount(boardView);
    return (
      <button
        key={boardId}
        type="button"
        className={`boardrow${boardId === app.activeBoardId ? " on" : ""}${app.openBoardIds.includes(boardId) ? " open" : ""}`}
        draggable
        data-board={boardId}
        title={`${definition.label}: ${definition.blurb}`}
        onClick={() => openBoard(boardId)}
        onDragStart={(event) => dragStart(event.nativeEvent, boardId)}
        onDragEnd={(event) => dragEnd(event.nativeEvent)}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          const fromBoardId = event.dataTransfer.getData("text/plain");
          if (fromBoardId && fromBoardId !== boardId && app.viewsByBoardId.has(fromBoardId)) {
            moveBoard(fromBoardId, boardId);
          }
        }}
      >
        <BoardIcon boardId={boardId} />
        <span className="btext">
          <b>{definition.label}</b>
          <small>{definition.blurb}</small>
        </span>
        {waiting > 0 && <span className="badge">{String(waiting)}</span>}
      </button>
    );
  });
}
