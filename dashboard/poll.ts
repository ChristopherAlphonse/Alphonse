import { requireElement } from "/static/dom.js";
import {
  parseJobs,
  parseJson,
  parseStages,
  request,
} from "/static/payloads.js";
import { renderAll, renderSidebar, renderTabs } from "/static/render.js";
import { isFinished, needsHumanCount, state } from "/static/state.js";
import type { BoardView, StagesPayload } from "/static/types.js";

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
  const pending = fetchJobs(boardView).finally(() =>
    inflightByBoardId.delete(boardId),
  );
  inflightByBoardId.set(boardId, pending);
  return pending;
}

function applyStages(boardView: BoardView, payload: StagesPayload): void {
  const builtInById = new Map(
    boardView.builtInStages.map((stage) => [stage.id, stage]),
  );
  boardView.definition.stages = payload.stageOrder.flatMap((stageId) => {
    const custom = payload.customStages[stageId];
    const stage =
      builtInById.get(stageId) ??
      (custom
        ? { id: stageId, label: custom.label, blurb: custom.blurb }
        : null);
    return stage ? [stage] : [];
  });
  boardView.proposal = payload.proposal;
}

async function fetchJobs(boardView: BoardView): Promise<void> {
  try {
    const [jobsResponse, stagesResponse] = await Promise.all([
      request(`/api/${boardView.definition.id}/jobs`),
      request(`/api/${boardView.definition.id}/stages`),
    ]);
    if (!jobsResponse.ok || !stagesResponse.ok) {
      throw new Error(`status ${jobsResponse.status}/${stagesResponse.status}`);
    }
    state.boardIsStale = jobsResponse.headers.get("X-Board-Stale") === "1";
    const stamp = jobsResponse.headers.get("X-Dist");
    if (stamp && pageStamp === null) {
      pageStamp = stamp;
    }
    state.pageChanged = Boolean(stamp && pageStamp !== stamp);
    if (
      state.pageChanged &&
      ![...state.editorsByKey.values()].some((handle) => handle.dirty())
    ) {
      window.location.reload();
      return;
    }
    const [jobsText, stagesText] = await Promise.all([
      jobsResponse.text(),
      stagesResponse.text(),
    ]);
    const payloadSignature = `${jobsText}\n${stagesText}`;
    if (payloadSignature === boardView.payloadSignature) {
      if (boardView.definition.id === state.activeBoardId) {
        renderTabs();
      } else {
        renderSidebar();
      }
      return;
    }
    boardView.payloadSignature = payloadSignature;
    boardView.jobs = parseJobs(parseJson(jobsText, "jobs"));
    // A filter whose tab just disappeared would leave an empty board with nothing selected.
    if (
      (boardView.filter === "needs" && needsHumanCount(boardView) === 0) ||
      (boardView.filter === "done" && !boardView.jobs.some(isFinished))
    ) {
      boardView.filter = "all";
    }
    applyStages(boardView, parseStages(parseJson(stagesText, "stages")));
    if (boardView.definition.id === state.activeBoardId) {
      renderAll();
    } else {
      renderSidebar();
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
