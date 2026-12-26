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

const STAGE_NEEDS_HUMAN = "needs-human";
const BUILD_COLUMN_STAGES = ["gate", "repair"];
const STAGE_REJECTED = "rejected";
const STAGE_BUILD = "build";
const STAGE_READY = "ready";

/**
 * The stage column a job is drawn in. Internal stages that have no column of their own map to
 * the one the user sees: a parked job to where it came from, gate and repair to build, rejected to ready.
 */
export function columnIdFor(boardView: BoardView, job: Job): string {
  const stage =
    job.stage === STAGE_NEEDS_HUMAN
      ? (job.parkedFrom ?? boardView.definition.homeStage)
      : job.stage;
  if (BUILD_COLUMN_STAGES.includes(stage)) {
    return STAGE_BUILD;
  }
  return stage === STAGE_REJECTED ? STAGE_READY : stage;
}

/**
 * The board and column labels a job appears under, looked up across every loaded board,
 * or null when no loaded board holds the job.
 */
export function jobPlace(jobId: string): { board: string; column: string } | null {
  for (const boardView of state.viewsByBoardId.values()) {
    const job = boardView.jobs.find((candidate) => candidate.id === jobId);
    if (!job) {
      continue;
    }
    const columnId = columnIdFor(boardView, job);
    const stage = boardView.definition.stages.find((candidate) => candidate.id === columnId);
    return { board: boardView.definition.label, column: stage?.label ?? columnId };
  }
  return null;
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
