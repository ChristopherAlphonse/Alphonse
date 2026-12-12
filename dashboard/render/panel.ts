import {
  createButton,
  createChip,
  createChipRow,
  createElement,
  requireElement,
} from "/static/lib/dom.js";
import { request } from "/static/store/payloads.js";
import { pollBoard } from "/static/store/poll.js";
import {
  currentJob,
  currentView,
  editorKeyFor,
  isFinished,
  isVisible,
  state,
} from "/static/store/state.js";
import type { BoardView, Job, Needs } from "/static/store/types.js";
import { postAction } from "/static/render/actions.js";
import { renderAll } from "/static/render/canvas.js";
import { openFileEditor, setEdside } from "/static/render/file.js";
import { boardIcon } from "/static/render/nav.js";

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

export function renderPanel(): void {
  if (document.activeElement?.tagName === "TEXTAREA") {
    return;
  }
  const job = currentJob();
  requireElement("panel").replaceChildren(...(job ? renderJobView(job) : renderOverview()));
}

export function selectJob(jobId: string): void {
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
