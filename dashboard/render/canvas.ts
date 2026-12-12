import { showEngine } from "/static/ask/engine.js";
import { createElement, requireElement } from "/static/lib/dom.js";
import { currentView, isVisible, MIN_ZOOM, state } from "/static/store/state.js";
import { drawWires } from "/static/board/wires.js";
import type { BoardView, Job, Stage } from "/static/store/types.js";
import { renderSidebar, renderTabs } from "/static/render/nav.js";
import { renderPanel, selectJob } from "/static/render/panel.js";

const CANVAS_HORIZONTAL_PADDING = 56;

const CANVAS_VERTICAL_PADDING = 200;

function stageIdFor(boardView: BoardView, job: Job): string {
  if (job.stage === "needs-human") {
    return job.parkedFrom ?? boardView.definition.homeStage;
  }
  if (job.stage === "gate") {
    return "build";
  }
  if (job.stage === "rejected") {
    return "ready";
  }
  return job.stage;
}

function renderStageNode(boardView: BoardView, stage: Stage, jobs: Job[]): HTMLElement {
  const hasWaitingJob = jobs.some((job) => job.needs !== null);
  const node = createElement(
    "section",
    `node${jobs.length ? " lit" : ""}${hasWaitingJob ? " hold" : ""}`,
  );
  node.dataset["stage"] = stage.id;
  const heading = createElement("h3", "", stage.label);
  heading.append(createElement("span", "", jobs.length ? String(jobs.length) : ""));
  const jobList = createElement("div", "jobs");
  for (const job of jobs) {
    const hasFailure = Number(job.report.BLOCKERS) > 0 || job.gate === "FAIL";
    const jobButton = createElement(
      "button",
      `jobchip${job.needs !== null ? " hold" : ""}${hasFailure ? " FAIL" : ""}${job.id === boardView.openId ? " on" : ""}`,
    );
    jobButton.type = "button";
    const jobText = createElement("div");
    jobText.append(createElement("span", "", job.title));
    const latestActivity = job.activity?.at(-1)?.text;
    if (latestActivity) {
      jobText.append(createElement("small", "", latestActivity));
    }
    jobButton.append(createElement("i"), jobText);
    jobButton.onclick = () => selectJob(job.id);
    jobList.append(jobButton);
  }
  node.append(heading, createElement("p", "", stage.blurb), jobList);
  return node;
}

function repoLabel(job: Job): string {
  return job.repo?.split("/").pop() ?? "";
}

function renderCanvas(): void {
  const boardView = currentView();
  const repoNames = boardView.jobs.length
    ? [...new Set(boardView.jobs.map(repoLabel))].sort()
    : [""];
  const showRepoLabels = repoNames.some(Boolean);
  const lanes = repoNames.map((repoName) => {
    const repoJobs = boardView.jobs.filter(
      (job) => repoLabel(job) === repoName && isVisible(boardView, job),
    );
    const stageRow = createElement(
      "div",
      showRepoLabels ? "nodes compact" : `nodes cols${boardView.definition.columns}`,
    );
    if (showRepoLabels) {
      stageRow.style.gridTemplateColumns = `repeat(${boardView.definition.stages.length}, 180px)`;
    }
    stageRow.append(
      ...boardView.definition.stages.map((stage) =>
        renderStageNode(
          boardView,
          stage,
          repoJobs.filter((job) => stageIdFor(boardView, job) === stage.id),
        ),
      ),
    );
    const lane = createElement("div", "lane");
    lane.append(
      createElement(
        "div",
        showRepoLabels ? "rowlabel repo" : "rowlabel",
        repoName || boardView.definition.lane,
      ),
      stageRow,
    );
    return lane;
  });
  requireElement("lanes").replaceChildren(...lanes);
  applyScale();
}

export function renderAll(): void {
  renderSidebar();
  renderTabs();
  renderCanvas();
  renderPanel();
  showEngine();
  for (const editor of state.editorsByKey.values()) {
    editor.refresh();
  }
}

export function applyScale(): void {
  if (!state.activeBoardId) {
    return;
  }
  const boardView = currentView();
  const lanes = requireElement("lanes");
  const canvas = requireElement("canvas");
  const rows = requireElement("rows");
  rows.style.transform = "none";
  const contentWidth = lanes.offsetWidth;
  const contentHeight = lanes.offsetHeight;
  const fitScale = Math.min(
    1,
    (canvas.clientWidth - CANVAS_HORIZONTAL_PADDING) / contentWidth,
    (canvas.clientHeight - CANVAS_VERTICAL_PADDING) / contentHeight,
  );
  state.currentScale = boardView.zoomOverride ?? Math.max(MIN_ZOOM, fitScale);
  rows.style.transform = `scale(${state.currentScale})`;
  requireElement("stage").style.width = `${contentWidth * state.currentScale}px`;
  requireElement("stage").style.height = `${contentHeight * state.currentScale}px`;
  drawWires(requireElement("wires"), lanes, state.currentScale);
}
