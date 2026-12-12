// Generated from store/state.ts by scripts/build-dashboard.ts. Do not edit.
export const MIN_ZOOM = 0.3;
export const state = {
  viewsByBoardId: new Map,
  boardOrder: [],
  openBoardIds: [],
  activeBoardId: null,
  editorsByKey: new Map,
  activeEditorKey: null,
  currentScale: 1,
  sidebarCollapsed: false,
  boardIsStale: false,
  pageChanged: false,
  actionRefusal: ""
};
export function currentView() {
  if (!state.activeBoardId) {
    throw new Error("no active board");
  }
  const boardView = state.viewsByBoardId.get(state.activeBoardId);
  if (!boardView) {
    throw new Error(`unknown active board: ${state.activeBoardId}`);
  }
  return boardView;
}
export function currentJob() {
  const boardView = currentView();
  return boardView.jobs.find((job) => job.id === boardView.openId);
}
export function isFinished(job) {
  return job.stage === "ready" || job.stage === "rejected";
}
export function isVisible(boardView, job) {
  if (boardView.filter === "needs") {
    return job.needs !== null;
  }
  if (boardView.filter === "done") {
    return isFinished(job);
  }
  return true;
}
export function needsHumanCount(boardView) {
  return boardView.jobs.filter((job) => job.needs !== null).length;
}
export const editorKeyFor = (boardId, jobId, fileName) => `${boardId}/${jobId}/${fileName}`;
