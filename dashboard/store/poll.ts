import { requireElement } from "@/lib/dom.ts";
import { parseJobs, parseJson, parseStages } from "@/store/payloads.ts";
import { fetchRevalidated } from "@/store/revalidate.ts";
import { renderAll } from "@/render/canvas.ts";
import { renderTabs } from "@/render/nav.ts";
import { isFinished, needsHumanCount, state, stateChanged } from "@/store/state.ts";
import type { BoardView, StagesPayload } from "@/store/types.ts";

const POLL_INTERVAL_MS = 2000;
let pageStamp: string | null = null;

const inflightByBoardId = new Map<string, Promise<void>>();

export function pollBoard(boardId: string | null): Promise<void> {
  if (!boardId) {
    return Promise.resolve();
  }
  const boardView = state.viewsByBoardId.get(boardId);
  if (!boardView) {
    return Promise.resolve();
  }
  const existing = inflightByBoardId.get(boardId);
  if (existing) {
    return existing;
  }
  const pending = fetchJobs(boardView).finally(() => inflightByBoardId.delete(boardId));
  inflightByBoardId.set(boardId, pending);
  return pending;
}

function applyStages(boardView: BoardView, payload: StagesPayload): void {
  const builtInById = new Map(boardView.builtInStages.map((stage) => [stage.id, stage]));
  boardView.definition.stages = payload.stageOrder.flatMap((stageId) => {
    const custom = payload.customStages[stageId];
    const stage =
      builtInById.get(stageId) ??
      (custom ? { id: stageId, label: custom.label, blurb: custom.blurb } : null);
    return stage ? [stage] : [];
  });
  boardView.proposal = payload.proposal;
}

async function fetchJobs(boardView: BoardView): Promise<void> {
  try {
    const [jobs, stages] = await Promise.all([
      fetchRevalidated(`/api/${boardView.definition.id}/jobs`),
      fetchRevalidated(`/api/${boardView.definition.id}/stages`),
    ]);
    state.boardIsStale = jobs.response.headers.get("X-Board-Stale") === "1";
    const stamp = jobs.response.headers.get("X-Dist");
    if (stamp && pageStamp === null) {
      pageStamp = stamp;
    }
    state.pageChanged = Boolean(stamp && pageStamp !== stamp);
    if (state.pageChanged && ![...state.editorsByKey.values()].some((handle) => handle.dirty())) {
      window.location.reload();
      return;
    }
    const payloadSignature = `${jobs.text}\n${stages.text}`;
    if (payloadSignature === boardView.payloadSignature) {
      if (boardView.definition.id === state.activeBoardId) {
        renderTabs();
      } else {
        stateChanged();
      }
      return;
    }
    boardView.payloadSignature = payloadSignature;
    boardView.jobs = parseJobs(parseJson(jobs.text, "jobs"));
    const isFilterTabGone =
      (boardView.filter === "needs" && needsHumanCount(boardView) === 0) ||
      (boardView.filter === "done" && !boardView.jobs.some(isFinished));
    if (isFilterTabGone) {
      boardView.filter = "all";
    }
    applyStages(boardView, parseStages(parseJson(stages.text, "stages")));
    if (boardView.definition.id === state.activeBoardId) {
      renderAll();
    } else {
      stateChanged();
      renderTabs();
    }
  } catch {
    requireElement("meta").textContent = "offline, retrying";
  }
}

let pollTimeoutId = 0;
let pollingStopped = false;

export function pollLoop(): void {
  if (pollingStopped) {
    return;
  }
  if (!document.hidden) {
    void Promise.all([...state.viewsByBoardId.keys()].map(pollBoard));
  }
  pollTimeoutId = window.setTimeout(pollLoop, POLL_INTERVAL_MS);
}

function stopPolling(): void {
  pollingStopped = true;
  window.clearTimeout(pollTimeoutId);
}

window.addEventListener("pagehide", stopPolling, { once: true });

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    void Promise.all([...state.viewsByBoardId.keys()].map(pollBoard));
  }
});
