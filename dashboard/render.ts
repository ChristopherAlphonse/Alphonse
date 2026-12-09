import { requestAnswer, showEngine } from "/static/ask.js";
import { BOARD_DEFINITIONS } from "/static/boards.js";
import {
  createButton,
  createChip,
  createChipRow,
  createElement,
  requireElement,
} from "/static/dom.js";
import { openEditor } from "/static/editor.js";
import { refusalReason, request } from "/static/payloads.js";
import { pollBoard } from "/static/poll.js";
import { persistEditors, saveLayout, type StoredEditor } from "/static/storage.js";
import {
  currentJob,
  currentView,
  editorKeyFor,
  isFinished,
  isVisible,
  MIN_ZOOM,
  needsHumanCount,
  state,
  type TabbedEditor,
} from "/static/state.js";
import { drawWires } from "/static/wires.js";
import type { BoardView, Filter, Job, Needs, Stage } from "/static/types.js";

const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;
const HTTP_UNPROCESSABLE = 422;
const CANVAS_HORIZONTAL_PADDING = 56;
const CANVAS_VERTICAL_PADDING = 200;
const STALE_BOARD_TEXT = "restart the board: its code changed since it started";
const PAGE_CHANGED_TEXT = "page code changed: save your edits, then reload";

export async function postAction(action: string, body: Record<string, unknown>): Promise<void> {
  const boardId = state.activeBoardId;
  if (!boardId) {
    return;
  }
  state.actionRefusal = "";
  try {
    const response = await request(`/api/${boardId}/${action}`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const reason = await refusalReason(response);
      state.actionRefusal = `Refused: ${action} (${response.status})${reason ? `: ${reason}` : ""}`;
    }
  } catch {
    state.actionRefusal = "offline";
  }
  await pollBoard(boardId);
}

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

function boardIcon(boardId: string): HTMLElement {
  const icon = createElement("span", "bico");
  icon.innerHTML = BOARD_DEFINITIONS[boardId]?.icon ?? "";
  return icon;
}

export function renderSidebar(): void {
  const list = requireElement("boardlist");
  list.replaceChildren(
    ...state.boardOrder.map((boardId) => {
      const boardView = state.viewsByBoardId.get(boardId);
      if (!boardView) {
        return createElement("span");
      }
      const rowButton = createElement(
        "button",
        `boardrow${boardId === state.activeBoardId ? " on" : ""}${state.openBoardIds.includes(boardId) ? " open" : ""}`,
      );
      rowButton.type = "button";
      rowButton.draggable = true;
      rowButton.dataset["board"] = boardId;
      rowButton.title = `${boardView.definition.label}: ${boardView.definition.blurb}`;
      const labelBox = createElement("span", "btext");
      labelBox.append(
        createElement("b", "", boardView.definition.label),
        createElement("small", "", boardView.definition.blurb),
      );
      rowButton.append(boardIcon(boardId), labelBox);
      const waitingJobCount = needsHumanCount(boardView);
      if (waitingJobCount) {
        rowButton.append(createElement("span", "badge", String(waitingJobCount)));
      }
      rowButton.onclick = () => openBoard(boardId);
      rowButton.ondragstart = (event) => dragStart(event, boardId);
      rowButton.ondragend = dragEnd;
      rowButton.ondragover = (event) => event.preventDefault();
      rowButton.ondrop = (event) => {
        event.preventDefault();
        const fromBoardId = event.dataTransfer?.getData("text/plain") ?? "";
        if (fromBoardId && fromBoardId !== boardId && state.viewsByBoardId.has(fromBoardId)) {
          state.boardOrder = state.boardOrder.filter((id) => id !== fromBoardId);
          state.boardOrder.splice(state.boardOrder.indexOf(boardId), 0, fromBoardId);
          saveLayout();
          renderSidebar();
        }
      };
      return rowButton;
    }),
  );
}

export function setSidebarCollapsed(collapsed: boolean): void {
  state.sidebarCollapsed = collapsed;
  document.body.classList.toggle("side-collapsed", collapsed);
  requireElement("side-toggle").setAttribute("aria-expanded", String(!collapsed));
  saveLayout();
  applyScale();
}

export function dragStart(event: DragEvent, boardId: string): void {
  event.dataTransfer?.setData("text/plain", boardId);
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "move";
  }
  document.body.classList.add("dragging");
  if (event.target instanceof HTMLElement) {
    event.target.classList.add("drag");
  }
}

export function dragEnd(event: DragEvent): void {
  document.body.classList.remove("dragging");
  if (event.target instanceof HTMLElement) {
    event.target.classList.remove("drag");
  }
  requireElement("boardtabs").classList.remove("over");
}

function dropTabIndex(clientX: number): number {
  const tabs = [...requireElement("boardtabs").querySelectorAll<HTMLElement>(".btab")];
  const index = tabs.findIndex(
    (tab) => clientX < tab.getBoundingClientRect().left + tab.offsetWidth / 2,
  );
  return index < 0 ? tabs.length : index;
}

export function dropOnTabs(event: DragEvent): void {
  event.preventDefault();
  document.body.classList.remove("dragging");
  const boardId = event.dataTransfer?.getData("text/plain") ?? "";
  if (!state.viewsByBoardId.has(boardId)) {
    return;
  }
  const targetIndex = dropTabIndex(event.clientX);
  const previousIndex = state.openBoardIds.indexOf(boardId);
  state.openBoardIds = state.openBoardIds.filter((id) => id !== boardId);
  state.openBoardIds.splice(
    previousIndex >= 0 && previousIndex < targetIndex ? targetIndex - 1 : targetIndex,
    0,
    boardId,
  );
  state.activeBoardId = boardId;
  state.activeEditorKey = null;
  saveLayout();
  renderAll();
}

export function openBoard(boardId: string): void {
  if (!state.viewsByBoardId.has(boardId)) {
    return;
  }
  if (!state.openBoardIds.includes(boardId)) {
    state.openBoardIds.push(boardId);
  }
  state.activeBoardId = boardId;
  state.activeEditorKey = null;
  saveLayout();
  renderAll();
}

function renderEditorTab(key: string, handle: TabbedEditor): HTMLElement {
  const tab = createElement("div", `btab etab${key === state.activeEditorKey ? " on" : ""}`);
  tab.title = `Editing ${handle.fileName}`;
  tab.append(createElement("span", "ename", handle.fileName));
  if (handle.dirty()) {
    tab.append(createElement("span", "edot"));
  }
  const closeButton = createButton("×", "tabx", () => handle.requestClose());
  closeButton.setAttribute("aria-label", `Close ${handle.fileName}`);
  closeButton.onclick = (event) => {
    event.stopPropagation();
    focusEditor(key);
    handle.requestClose();
  };
  tab.append(closeButton);
  tab.onclick = () => focusEditor(key);
  return tab;
}

export function renderTabs(): void {
  const strip = requireElement("boardtabs");
  strip.replaceChildren(
    ...[...state.editorsByKey].map(([key, handle]) => renderEditorTab(key, handle)),
  );
  for (const [key, handle] of state.editorsByKey) {
    if (key === state.activeEditorKey) {
      continue;
    }
    handle.hide();
  }
  const boardView = currentView();
  const finishedJobCount = boardView.jobs.filter(isFinished).length;
  const filterDefinitions: [Filter, string, number, string][] = [
    ["all", "Pipeline", 0, ""],
    ["needs", "Needs you", needsHumanCount(boardView), ""],
    ["done", boardView.definition.doneLabel, finishedJobCount, "ok"],
  ];
  const shownFilters = filterDefinitions.filter(([id, , count]) => id === "all" || count > 0);
  requireElement("filters").replaceChildren(
    ...shownFilters.map(([id, label, count, className]) => {
      const filterButton = createButton(label, `tab${boardView.filter === id ? " on" : ""}`, () => {
        state.activeEditorKey = null;
        boardView.filter = id;
        renderAll();
      });
      if (count) {
        filterButton.append(createElement("span", `badge ${className}`, String(count)));
      }
      return filterButton;
    }),
  );
  let metaText = "";
  if (state.pageChanged) {
    metaText = PAGE_CHANGED_TEXT;
  } else if (state.boardIsStale) {
    metaText = STALE_BOARD_TEXT;
  } else if (state.actionRefusal) {
    metaText = state.actionRefusal;
  }
  requireElement("meta").textContent = metaText;
  updateFaviconAndTitle();
}

export function focusEditor(key: string): void {
  const handle = state.editorsByKey.get(key);
  if (!handle) {
    return;
  }
  state.activeEditorKey = key;
  renderTabs();
  handle.show();
  persistEditors();
}

// The server puts the repo name in the brand, so the tab title can reuse it.
const projectName = document.querySelector(".brand b")?.textContent || "Alphonse";

function updateFaviconAndTitle(): void {
  const waitingJobCount = [...state.viewsByBoardId.values()].reduce(
    (total, boardView) => total + needsHumanCount(boardView),
    0,
  );
  const faviconHref = `/favicon-${state.activeBoardId || "alphonse"}.svg?dot=${waitingJobCount ? 1 : 0}`;
  const faviconLink = document.getElementById("favicon");
  if (faviconLink && faviconLink.getAttribute("href") !== faviconHref) {
    faviconLink.setAttribute("href", faviconHref);
  }
  document.title = `${waitingJobCount ? `(${waitingJobCount}) ` : ""}${projectName}${state.activeBoardId ? ` · ${currentView().definition.label}` : ""}`;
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

function createSection(...children: (HTMLElement | null)[]): HTMLElement {
  const section = createElement("div", "sec");
  section.append(...children.filter((child): child is HTMLElement => child !== null));
  return section;
}

function createHeading(text: string, count?: number): HTMLElement {
  const heading = createElement("h3", "", text);
  if (count !== undefined) {
    heading.append(createElement("span", "c", String(count)));
  }
  return heading;
}

function createStats(...pairs: [string | number, string][]): HTMLElement {
  const box = createElement("div", "stats");
  for (const [value, label] of pairs) {
    const stat = createElement("div");
    stat.append(createElement("b", "", String(value)), createElement("span", "", label));
    box.append(stat);
  }
  return box;
}

function stateClass(job: Job): string {
  if (job.needs !== null) {
    return "warn";
  }
  if (job.gate === "FAIL" || Number(job.report.BLOCKERS) > 0) {
    return "bad";
  }
  if (isFinished(job)) {
    return "done";
  }
  return "ok";
}

function createListRow(job: Job): HTMLButtonElement {
  const rowButton = createElement("button", "lrow");
  rowButton.type = "button";
  const text = createElement("div", "rt");
  text.append(
    createElement("div", "rn", job.title),
    createElement(
      "div",
      "rd",
      `${job.id} at ${job.stage}${job.needs !== null ? ", waiting on you" : ""}`,
    ),
  );
  rowButton.append(
    createElement("span", `dot ${stateClass(job)}`),
    text,
    createElement("span", "rc", `${job.files.length} files`),
  );
  rowButton.onclick = () => selectJob(job.id);
  return rowButton;
}

function createProposalBox(
  boardView: BoardView,
  proposal: NonNullable<BoardView["proposal"]>,
): HTMLElement {
  const box = createElement("div", "callout");
  const orderStrip = createElement("div", "porder");
  for (const stageId of proposal.stageOrderByBoard[boardView.definition.id] ?? []) {
    const label = boardView.builtInStages.find((stage) => stage.id === stageId)?.label ?? stageId;
    orderStrip.append(
      createElement(
        "span",
        `pchip${proposal.changedStageIds.includes(stageId) ? " new" : ""}`,
        label,
      ),
    );
  }
  const message = createElement(
    "p",
    "pmsg",
    proposal.isStale
      ? "The pipeline changed after this was prepared. Discard it and ask again."
      : "Nothing changes until you click Apply.",
  );
  const runAction = async (action: "applypipe" | "discardpipe"): Promise<void> => {
    try {
      const response = await request(`/api/${boardView.definition.id}/${action}`, {
        method: "POST",
        body: JSON.stringify({ id: "" }),
      });
      message.textContent = response.ok
        ? ""
        : "Refused: the pipeline changed, or a job sits in a stage this removes.";
    } catch {
      message.textContent = "offline";
    }
    await pollBoard(boardView.definition.id);
  };
  const applyButton = createButton("Apply", "btn go", () => void runAction("applypipe"));
  applyButton.disabled = proposal.isStale;
  box.append(
    createElement("b", "", "Waiting for you"),
    ...proposal.operations.map((operation) => createElement("p", "", operation)),
    orderStrip,
    message,
    createChipRow(
      applyButton,
      createButton("Discard", "btn", () => void runAction("discardpipe")),
    ),
  );
  return box;
}

function renderOverview(): HTMLElement[] {
  const boardView = currentView();
  const waitingJobs = boardView.jobs.filter((job) => job.needs !== null);
  const header = createElement("div", "ph");
  header.append(boardIcon(boardView.definition.id), createElement("span", "kindlabel", "Board"));
  const jobList = createElement("div", "list");
  const visibleJobs = boardView.jobs.filter((job) => isVisible(boardView, job));
  jobList.append(...visibleJobs.map(createListRow));
  return [
    createSection(
      header,
      createElement("h2", "pt", boardView.definition.label),
      createElement("p", "pd", boardView.definition.intro),
      createElement("div", "gap"),
      createStats(
        [waitingJobs.length, "need you"],
        [boardView.jobs.filter(isFinished).length, "done"],
      ),
    ),
    ...(boardView.proposal
      ? [
          createSection(
            createHeading("Pipeline change"),
            createProposalBox(boardView, boardView.proposal),
          ),
        ]
      : []),
    ...(waitingJobs.length
      ? [
          createSection(
            createHeading("Needs you", waitingJobs.length),
            ...waitingJobs.map((job) => {
              const callout = createElement("button", "callout");
              callout.type = "button";
              callout.append(
                createElement("b", "", job.title),
                createElement("span", "", job.needs.action),
              );
              callout.onclick = () => selectJob(job.id);
              return callout;
            }),
          ),
        ]
      : []),
    createSection(
      createHeading("Jobs"),
      visibleJobs.length
        ? jobList
        : createElement("p", "pd empty", "No jobs yet. Ask an agent to run it, or type below."),
    ),
  ];
}

function createNeedsCallout(needs: Needs, job: Job): HTMLElement {
  const box = createElement("div", "callout amber");
  box.append(
    createElement("b", "", `Needs you: ${needs.action}`),
    createElement("p", "", needs.why),
    createElement("p", "", needs.todo),
  );
  box.append(
    createButton(
      needs.action,
      "btn",
      () =>
        void postAction(currentView().definition.humanActionPath(job), {
          id: job.id,
        }),
    ),
  );
  return box;
}

const POST_NOTES: Record<string, string> = {
  requested:
    "Post requested. The agent posts comments.md to the merge request; this shows Posted when posted.md appears.",
  posted: "Posted. See posted.md under Files for the links.",
};

function renderPostComments(job: Job): HTMLElement {
  const phase = job.postState ?? "";
  const body = createElement(
    "p",
    "pd",
    POST_NOTES[phase] ?? "comments.md is written and nothing has been posted yet.",
  );
  if (!job.canPost) {
    return createSection(createHeading("Comments"), body);
  }
  const actionRow = createElement("div", "actions");
  actionRow.append(
    createButton("Post comments", "btn", () => void postAction("postcomments", { id: job.id })),
  );
  return createSection(createHeading("Comments"), body, actionRow);
}

function renderReviewHandoff(job: Job): HTMLElement {
  if (job.reviewJob) {
    return createSection(
      createHeading("Review"),
      createElement("p", "pd", `Review job: ${job.reviewJob}`),
    );
  }
  const actionRow = createElement("div", "actions");
  actionRow.append(
    createButton(
      "Review this branch",
      "btn ghost",
      () => void postAction("reviewbranch", { id: job.id }),
    ),
  );
  return createSection(
    createHeading("Review"),
    createElement(
      "p",
      "pd",
      "Start a full review of this branch: several reviewers, then reconcile and verify.",
    ),
    actionRow,
  );
}

function renderSkillsSection(job: Job): HTMLElement {
  const tags = createElement("div", "tags");
  const names = [job.stageSkill, ...job.stack].filter((name) => name);
  tags.append(...names.map((name) => createElement("span", "tag", name)));
  if (!names.length) {
    tags.append(createElement("span", "pd empty", "No skill for this stage"));
  }
  return createSection(createHeading("Skills"), tags);
}

function renderStageNote(job: Job): HTMLElement {
  const noteInput = createElement("textarea");
  noteInput.rows = 2;
  noteInput.placeholder = `Note for the ${job.stage} stage. The next agent follows it.`;
  noteInput.value = job.briefs?.[job.stage] ?? "";
  const actionRow = createElement("div", "actions");
  actionRow.append(
    createButton(
      "Save note",
      "btn ghost",
      () =>
        void postAction("brief", {
          id: job.id,
          stage: job.stage,
          text: noteInput.value,
        }),
    ),
  );
  return createSection(createHeading("Stage note"), noteInput, actionRow);
}

const GIT_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10"/><path d="M18 9c0 5-12 3-12 8"/></svg>';

function createPlaceBox(where: string): HTMLElement {
  const box = createElement("div", "pp");
  const icon = createElement("span");
  icon.innerHTML = GIT_ICON;
  box.append(icon, createElement("span", "", where));
  return box;
}

function renderJobView(job: Job): HTMLElement[] {
  const boardView = currentView();
  const header = createElement("div", "ph");
  header.append(
    createButton("←", "iconbtn", closeJob),
    createElement("span", "kindlabel", boardView.definition.kind),
  );
  const latestActivity = job.activity?.at(-1);
  const placeText = boardView.definition.place(job);
  const statusRows = boardView.definition.statusBits(job).filter((bits) => bits.length);
  const fileButtons = job.files.map((fileName) => {
    const fileButton = createElement(
      "button",
      `lrow${state.editorsByKey.has(editorKeyFor(boardView.definition.id, job.id, fileName)) ? " on" : ""}`,
    );
    fileButton.type = "button";
    fileButton.title = "Open in the editor";
    const fileText = createElement("div", "rt");
    fileText.append(createElement("div", "rn", fileName));
    fileButton.append(createElement("span", "dot file"), fileText);
    fileButton.onclick = () => void openFileEditor(fileName);
    return fileButton;
  });
  const fileList = createElement("div", "list");
  fileList.append(...fileButtons);
  return [
    createSection(
      header,
      createElement("h2", "pt", job.title),
      createElement(
        "p",
        `pd${latestActivity ? "" : " empty"}`,
        latestActivity ? `now: ${latestActivity.text}` : job.id,
      ),
      placeText ? createPlaceBox(placeText) : null,
      createElement("div", "gap"),
      createStats(...boardView.definition.stats(job)),
    ),
    ...(job.needs ? [createSection(createNeedsCallout(job.needs, job))] : []),
    ...(job.canReview || job.reviewJob ? [renderReviewHandoff(job)] : []),
    ...(job.postState ? [renderPostComments(job)] : []),
    ...(statusRows.length
      ? [
          createSection(
            createHeading("Status"),
            ...statusRows.map((bits) =>
              createChipRow(...bits.map((bit) => createChip(bit.text, bit.cls ?? ""))),
            ),
          ),
        ]
      : []),
    renderSkillsSection(job),
    renderStageNote(job),
    createSection(createHeading("Files", job.files.length), fileList),
  ];
}

function renderPanel(): void {
  if (document.activeElement?.tagName === "TEXTAREA") {
    return;
  }
  const job = currentJob();
  requireElement("panel").replaceChildren(...(job ? renderJobView(job) : renderOverview()));
}

type FileRead = { text: string; base: string };

async function readFileSnapshot(
  boardId: string,
  jobId: string,
  fileName: string,
): Promise<FileRead | null> {
  try {
    const response = await request(
      `/api/${boardId}/file?job=${encodeURIComponent(jobId)}&name=${encodeURIComponent(fileName)}`,
    );
    return response.ok
      ? {
          text: await response.text(),
          base: response.headers.get("X-Base") ?? "",
        }
      : null;
  } catch {
    return null;
  }
}

const SAVE_ERROR_MESSAGES: Record<number, string> = {
  [HTTP_CONFLICT]: "The file changed on disk after you opened it. Reload, then edit again.",
  [HTTP_UNPROCESSABLE]:
    "Lines like STATUS: and VERDICT: steer the board. They cannot be edited here.",
  [HTTP_BAD_REQUEST]: "That edit was refused.",
};

export async function openFileEditor(fileName: string, target?: StoredEditor): Promise<void> {
  const boardView = currentView();
  if (!target && !boardView.openId) {
    return;
  }
  const boardId = target?.boardId ?? boardView.definition.id;
  const jobId = target?.jobId ?? boardView.openId ?? "";
  const key = editorKeyFor(boardId, jobId, fileName);
  if (state.editorsByKey.has(key)) {
    focusEditor(key);
    return;
  }
  const snapshot = await readFileSnapshot(boardId, jobId, fileName);
  if (!snapshot || state.editorsByKey.has(key)) {
    return; // a second click on the same file opened it while this one was reading
  }
  const editorHandle = openEditor({
    jobId,
    fileName,
    ...snapshot,
    initial: target?.state ?? null,
    persist: persistEditors,
    load: () => readFileSnapshot(boardId, jobId, fileName),
    save: async (text, base) => {
      try {
        const response = await request(`/api/${boardId}/save`, {
          method: "POST",
          body: JSON.stringify({ id: jobId, name: fileName, base, text }),
        });
        if (!response.ok) {
          return {
            ok: false,
            error: SAVE_ERROR_MESSAGES[response.status] ?? `Refused (${response.status}).`,
          };
        }
        const reloaded = await readFileSnapshot(boardId, jobId, fileName);
        return { ok: true, base: reloaded?.base ?? "" };
      } catch {
        return { ok: false, error: "offline" };
      }
    },
    comment: (text) => requestAnswer(text),
    action: () => {
      const view = state.viewsByBoardId.get(boardId);
      const job = view?.jobs.find((candidate) => candidate.id === jobId);
      if (!view || !job?.needs) {
        return null;
      }
      return {
        label: job.needs.action,
        run: () => postAction(view.definition.humanActionPath(job), { id: job.id }),
      };
    },
    back: () => {
      state.activeEditorKey = null;
      persistEditors();
      renderAll();
    },
    changed: renderTabs,
    closed: () => {
      state.editorsByKey.delete(key);
      if (state.activeEditorKey === key) {
        state.activeEditorKey = null;
      }
      persistEditors();
      renderAll();
    },
  });
  state.editorsByKey.set(key, { ...editorHandle, fileName, boardId, jobId });
  if (!target) {
    focusEditor(key);
  }
  persistEditors();
}

function selectJob(jobId: string): void {
  const boardView = currentView();
  boardView.openId = jobId;
  document.body.classList.add("with-panel");
  setEdside(false);
  renderAll();
}

function closeJob(): void {
  currentView().openId = null;
  renderAll();
}

// The editor covers the board, so a board control first takes you back to the board.
export function leaveEditorIfOpen(): boolean {
  if (!state.activeEditorKey) {
    return false;
  }
  state.activeEditorKey = null;
  renderAll();
  return true;
}

export function setEdside(collapsed: boolean): void {
  document.body.classList.toggle("edside", collapsed);
  const handle = requireElement("edside-toggle");
  handle.setAttribute("aria-expanded", String(!collapsed));
  handle.title = collapsed ? "Show panel" : "Collapse panel";
  requireElement("panel").inert = collapsed;
  saveLayout();
}
