import { useSyncExternalStore } from "react";
import type { EditorHandle } from "@/editor/types.ts";
import type { BoardView, Job } from "@/store/types.ts";

const DEFAULT_MIN_ZOOM = 0.3;
export const MIN_ZOOM = DEFAULT_MIN_ZOOM;

export type TabbedEditor = EditorHandle & {
  fileName: string;
  boardId: string;
  jobId: string;
};

interface AppState {
  viewsByBoardId: Map<string, BoardView>;
  boardOrder: string[];
  activeBoardId: string | null;
  editorsByKey: Map<string, TabbedEditor>;
  activeEditorKey: string | null;
  currentScale: number;
  sidebarCollapsed: boolean;
  boardIsStale: boolean;
  pageChanged: boolean;
  actionRefusal: string;
}

export const state: AppState = {
  viewsByBoardId: new Map(),
  boardOrder: [],
  activeBoardId: null,
  editorsByKey: new Map(),
  activeEditorKey: null,
  currentScale: 1,
  sidebarCollapsed: false,
  boardIsStale: false,
  pageChanged: false,
  actionRefusal: "",
};

let version = 0;
const listeners = new Set<() => void>();

export function stateChanged(): void {
  version++;
  for (const listener of listeners) {
    listener();
  }
}

export function onStateChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useBoardState(): AppState {
  useSyncExternalStore(onStateChange, () => version);
  return state;
}

export function currentView(): BoardView {
  if (!state.activeBoardId) {
    throw new Error("no active board");
  }
  const boardView = state.viewsByBoardId.get(state.activeBoardId);
  if (!boardView) {
    throw new Error(`unknown active board: ${state.activeBoardId}`);
  }
  return boardView;
}

export function currentJob(): Job | undefined {
  const boardView = currentView();
  return boardView.jobs.find((job) => job.id === boardView.openId);
}

export function isFinished(job: Job): boolean {
  return job.stage === "ready" || job.stage === "rejected";
}

export function isVisible(boardView: BoardView, job: Job): boolean {
  if (boardView.filter === "needs") {
    return job.needs !== null;
  }
  if (boardView.filter === "done") {
    return isFinished(job);
  }
  return true;
}

export type JobStatus = "warn" | "bad" | "ok" | "live";

export function jobStatus(job: Job): JobStatus {
  if (job.needs !== null) {
    return "warn";
  }
  if (job.gate === "FAIL" || Number(job.report.BLOCKERS) > 0) {
    return "bad";
  }
  return isFinished(job) ? "ok" : "live";
}

export function needsHumanCount(boardView: BoardView): number {
  return boardView.jobs.filter((job) => job.needs !== null).length;
}

export const editorKeyFor = (boardId: string, jobId: string, fileName: string): string =>
  `${boardId}/${jobId}/${fileName}`;
