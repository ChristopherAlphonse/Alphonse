import { createButton, createElement, createIcon, requireElement } from "/static/lib/dom.js";
import { request } from "/static/store/payloads.js";
import {
  duration,
  parseAudit,
  parseRun,
  short,
  status,
  steps,
  sumTokens,
  text,
  toolSummary,
  type AuditLine,
  type Run,
  type Step,
  type Tokens,
} from "/static/board/sessions-data.js";

type View = "run" | "tick" | "audit";

const REFRESH_MS = 3000;
const IDLE_REFRESH_MS = 15_000;
const NEAR_BOTTOM_PX = 80;
const STAGE_SOURCES = new Set(["stage", "probe"]);
const RING = "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18";
const ICONS = {
  menu: ["M4 6h16", "M4 12h10", "M4 18h7", "M17 15l3 3-3 3"],
  ok: [RING, "M8.5 12.5l2.5 2.5 4.5-5"],
  failed: [RING, "M9.5 9.5l5 5", "M14.5 9.5l-5 5"],
  stopped: [RING, "M9 12h6"],
  live: ["M12 3a9 9 0 1 1-9 9"],
  agent: ["M12 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8", "M5 20a7 7 0 0 1 14 0"],
  workers: ["M4 12h3l2-5 4 10 2-5h5"],
  chat: ["M5 5h14v10H9l-4 4z"],
  terminal: ["M5 7l4 4-4 4", "M11 16h8"],
  audit: ["M8 6h12", "M8 12h12", "M8 18h12", "M4 6h.01", "M4 12h.01", "M4 18h.01"],
  clock: [RING, "M12 7v5l3 2"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  chevron: ["M9 6l6 6-6 6"],
} as const;

let runs: Run[] = [];
let job = "";
let view: View = "run";
let selected = "";
let detail: Run | null = null;
let agentFilter = "";
let tickLines: string[] = [];
let audit: AuditLine[] = [];
let timer = 0;

const scoped = (): Run[] => runs.filter((run) => !job || run.job === job);
const icon = (name: keyof typeof ICONS, className = ""): SVGSVGElement => {
  const svg = createIcon(ICONS[name]);
  svg.setAttribute("class", `ss-icon ${className}`.trim());
  return svg;
};

function stateIcon(state: string): SVGSVGElement {
  if (state === "live") {
    return icon("live", "ss-state live");
  }
  if (state === "ok" || state === "done") {
    return icon("ok", "ss-state ok");
  }
  return state === "stopped"
    ? icon("stopped", "ss-state stopped")
    : icon("failed", "ss-state failed");
}

function stat(label: string, value: number, title = ""): HTMLElement {
  const cell = createElement("span", "ss-stat");
  cell.title = title;
  cell.append(createElement("span", "", label), createElement("b", "", short(value)));
  return cell;
}

function compactTokens(tokens: Tokens): HTMLElement {
  const row = createElement("div", "ss-stats");
  const cache = tokens.cacheRead + tokens.cacheWrite;
  row.append(
    stat("In", tokens.input),
    stat("Cache", cache, `${tokens.cacheRead} read, ${tokens.cacheWrite} written`),
    stat("Out", tokens.output),
  );
  return row;
}

function fullTokens(tokens: Tokens | null, harness: string): HTMLElement {
  const row = createElement("div", "ss-stats");
  if (!tokens) {
    row.append(createElement("span", "ss-muted", `${harness} reports no token counts`));
    return row;
  }
  row.append(
    stat("In", tokens.input),
    stat("Cache read", tokens.cacheRead),
    stat("Cache write", tokens.cacheWrite),
    stat("Out", tokens.output),
  );
  return row;
}

function runTitle(run: Run): string {
  const what = STAGE_SOURCES.has(run.source) ? run.stage || run.source : run.source;
  return job || !run.job ? what : `${what} · ${run.job}`;
}

function pick(next: View, id = ""): void {
  view = next;
  if (id && id !== selected) {
    selected = id;
    agentFilter = "";
    detail = null;
  }
  void refresh();
}

function group(label: string, name: keyof typeof ICONS, rows: HTMLElement[]): HTMLElement[] {
  if (!rows.length) {
    return [];
  }
  const head = createElement("div", "ss-group");
  head.append(icon(name), createElement("span", "", label));
  return [head, ...rows];
}

function navRow(
  on: boolean,
  lead: Element,
  title: string,
  meta: string,
  onClick: () => void,
  badge = "",
): HTMLElement {
  const row = createButton("", `ss-row${on ? " on" : ""}`, onClick);
  const name = createElement("span", "ss-row-title", title);
  row.append(lead, name, createElement("small", "ss-row-meta", meta));
  if (badge) {
    row.append(createElement("span", "ss-badge", badge));
  }
  return row;
}

function runRow(run: Run): HTMLElement {
  const total = run.tokens;
  const workers = Object.keys(run.agents).length;
  return navRow(
    view === "run" && run.id === selected,
    stateIcon(status(run).split(" ")[0] ?? ""),
    runTitle(run),
    [
      run.harness,
      duration(run),
      workers ? `${workers} workers` : "",
      total ? `${short(total.output)} out` : "",
    ]
      .filter(Boolean)
      .join(" · "),
    () => pick("run", run.id),
    run.live ? "Live" : "",
  );
}

function workerRows(): HTMLElement[] {
  if (view !== "run" || !detail) {
    return [];
  }
  return Object.entries(detail.agents).map(([id, agent], index) => {
    const lead = createElement("span", "ss-lead");
    lead.append(stateIcon(agent.status), createElement("span", "ss-num", `#${index + 1}`));
    return navRow(
      agentFilter === id,
      lead,
      agent.label,
      [agent.status, agent.tokens ? `${short(agent.tokens.output)} out` : ""]
        .filter(Boolean)
        .join(" · "),
      () => {
        agentFilter = agentFilter === id ? "" : id;
        render();
      },
      agent.status === "live" ? "Live" : "",
    );
  });
}

function sidebar(): HTMLElement {
  const side = createElement("aside", "ss-side");
  const head = createElement("div", "ss-side-head");
  const select = createElement("select", "ss-select");
  select.setAttribute("aria-label", "Job");
  for (const value of ["", ...new Set(runs.map((run) => run.job).filter(Boolean))]) {
    const option = createElement("option", "", value || "All jobs");
    option.value = value;
    option.selected = value === job;
    select.append(option);
  }
  select.onchange = () => {
    job = select.value;
    selected = scoped()[0]?.id ?? "";
    detail = null;
    agentFilter = "";
    void refresh();
  };
  const title = createElement("div", "ss-side-title");
  const picker = createElement("label", "ss-picker");
  picker.append(select, icon("chevron", "ss-picker-icon"));
  title.append(createElement("span", "", "Sessions"), picker);
  head.append(
    title,
    createElement("div", "ss-caption", "Task total"),
    compactTokens(sumTokens(scoped().map((run) => run.tokens))),
  );
  const nav = createElement("nav", "ss-nav");
  const stageRuns = scoped().filter((run) => STAGE_SOURCES.has(run.source));
  const chatRuns = scoped().filter((run) => !STAGE_SOURCES.has(run.source));
  nav.append(
    ...group("Stage agents", "agent", stageRuns.map(runRow)),
    ...group("Workers", "workers", workerRows()),
    ...group("Chat", "chat", chatRuns.map(runRow)),
    ...group("System", "terminal", [
      navRow(view === "tick", icon("terminal", "ss-state sys"), "Tick log", "loop.log", () =>
        pick("tick"),
      ),
      navRow(
        view === "audit",
        icon("audit", "ss-state sys"),
        "Audit events",
        job ? `audit.log · ${job}` : "audit.log",
        () => pick("audit"),
      ),
    ]),
  );
  if (!scoped().length) {
    nav.prepend(
      createElement(
        "p",
        "ss-empty",
        "No agent runs yet. They appear once tick or chat starts an agent.",
      ),
    );
  }
  side.append(head, nav);
  return side;
}

function pill(label: string, className = ""): HTMLElement {
  return createElement("span", `ss-pill ${className}`.trim(), label);
}

function header(
  title: string,
  pills: HTMLElement[],
  aside: HTMLElement[],
  below: HTMLElement[] = [],
): HTMLElement {
  const head = createElement("header", "ss-head");
  const row = createElement("div", "ss-head-row");
  const close = createButton("", "ss-close", () => toggle(false));
  close.setAttribute("aria-label", "Close sessions");
  close.append(icon("close"));
  const right = createElement("div", "ss-head-aside");
  right.append(...aside, close);
  row.append(createElement("h2", "", title), ...pills, createElement("span", "ss-grow"), right);
  head.append(row, ...below);
  return head;
}

function callRow(step: Step, run: Run): HTMLElement {
  const call = step.call;
  const output = step.output;
  const failed = output?.kind === "error";
  const block = createElement("details", `ss-call${failed ? " failed" : ""}`);
  const summary = createElement("summary");
  const agent = call && call.agent !== "main" && !agentFilter ? run.agents[call.agent]?.label : "";
  const orphan = failed ? "error" : "output";
  summary.append(
    icon("chevron", "ss-chevron"),
    createElement("span", "ss-tool", call ? call.title || "tool" : orphan),
    createElement(
      "span",
      "ss-call-text",
      call ? toolSummary(call.body) : (output?.body.split("\n")[0] ?? ""),
    ),
    ...(agent ? [createElement("span", "ss-agent", agent)] : []),
    ...(failed ? [createElement("span", "ss-badge bad", "failed")] : []),
  );
  block.append(summary);
  if (call) {
    block.append(createElement("div", "ss-label", "Input"), createElement("pre", "", call.body));
  }
  if (output) {
    block.append(
      createElement("div", "ss-label", failed ? "Error" : "Output"),
      createElement("pre", "", output.body || "(empty)"),
    );
  }
  return block;
}

function messageRow(step: Step, run: Run): HTMLElement {
  const event = step.text;
  const bubble = createElement("div", "ss-msg");
  if (event && event.agent !== "main" && !agentFilter) {
    bubble.append(createElement("span", "ss-agent", run.agents[event.agent]?.label ?? event.agent));
  }
  bubble.append(createElement("div", "ss-msg-text", event?.body ?? ""));
  return bubble;
}

function runPane(): HTMLElement[] {
  if (!detail) {
    return [
      header("Sessions", [], []),
      createElement("p", "ss-empty center", "Pick a run to see what its agent did."),
    ];
  }
  const run = detail;
  const worker = agentFilter ? run.agents[agentFilter] : undefined;
  const time = createElement("span", "ss-time");
  time.append(icon("clock"), createElement("span", "", duration(run)));
  const back = worker
    ? [
        createButton(`← ${runTitle(run)}`, "ss-back", () => {
          agentFilter = "";
          render();
        }),
      ]
    : [];
  const head = header(
    worker ? worker.label : runTitle(run),
    [pill(run.harness), ...(run.model ? [pill(run.model)] : []), ...back],
    [
      time,
      pill(
        worker?.status ?? status(run),
        `state ${(worker?.status ?? status(run)).split(" ")[0] ?? ""}`,
      ),
    ],
    [fullTokens(worker ? worker.tokens : run.tokens, run.harness)],
  );
  const feed = createElement("div", "ss-feed");
  const column = createElement("div", "ss-column");
  const shown = steps(run.events.filter((event) => !agentFilter || event.agent === agentFilter));
  column.append(...shown.map((step) => (step.text ? messageRow(step, run) : callRow(step, run))));
  if (!shown.length) {
    column.append(
      createElement(
        "p",
        "ss-empty center",
        run.live ? "Waiting for the agent's first event…" : "No events recorded.",
      ),
    );
  }
  feed.append(column);
  return [head, feed];
}

function tickPane(): HTMLElement[] {
  const feed = createElement("div", "ss-feed");
  const column = createElement("div", "ss-column");
  column.append(
    createElement(
      "pre",
      "ss-log",
      tickLines.join("\n") || "loop.log is empty or missing: the tick loop has not run here.",
    ),
  );
  feed.append(column);
  return [
    header(
      "Tick log",
      [pill("loop.log")],
      [],
      [createElement("div", "ss-muted", "The last 400 lines the tick CLI printed.")],
    ),
    feed,
  ];
}

function auditPane(): HTMLElement[] {
  const feed = createElement("div", "ss-feed");
  const column = createElement("div", "ss-column");
  for (const line of audit) {
    const row = createElement("div", "ss-audit");
    row.append(
      createElement("time", "", line.ts.replace("T", " ").replace("Z", "")),
      pill(line.actor, `actor ${line.actor}`),
      createElement("b", "", line.action),
      createElement("span", "", [line.job, line.detail].filter(Boolean).join(" · ")),
    );
    column.append(row);
  }
  if (!audit.length) {
    column.append(createElement("p", "ss-empty center", "No audit events."));
  }
  feed.append(column);
  return [
    header(
      "Audit events",
      job ? [pill(job)] : [],
      [],
      [createElement("div", "ss-muted", "Who moved what, newest last.")],
    ),
    feed,
  ];
}

const PANES: Record<View, () => HTMLElement[]> = { run: runPane, tick: tickPane, audit: auditPane };

function render(): void {
  const popover = requireElement("runs-pop");
  const old = popover.querySelector(".ss-feed");
  const stick = !old || old.scrollHeight - old.scrollTop - old.clientHeight < NEAR_BOTTOM_PX;
  const oldTop = old?.scrollTop ?? 0;
  const open = new Set(
    [...popover.querySelectorAll(".ss-feed details")].flatMap((node, index) =>
      node instanceof HTMLDetailsElement && node.open ? [index] : [],
    ),
  );
  const main = createElement("section", "ss-main");
  main.append(...PANES[view]());
  popover.replaceChildren(sidebar(), main);
  for (const [index, node] of [...popover.querySelectorAll(".ss-feed details")].entries()) {
    if (node instanceof HTMLDetailsElement && open.has(index)) {
      node.open = true;
    }
  }
  const feed = popover.querySelector(".ss-feed");
  if (feed) {
    feed.scrollTop = stick ? feed.scrollHeight : oldTop;
  }
}

async function fetchJson(path: string): Promise<unknown> {
  try {
    const response = await request(path);
    return response.ok ? ((await response.json()) as unknown) : null;
  } catch {
    return null;
  }
}

async function refresh(): Promise<void> {
  const body = await fetchJson("/api/runs");
  runs = Array.isArray(body) ? body.map(parseRun).filter((run): run is Run => run !== null) : [];
  selected ||= scoped()[0]?.id ?? "";
  const live = runs.filter((run) => run.live).length;
  const button = requireElement("runs-btn");
  button.classList.toggle("runs-live", live > 0);
  button.title = live ? `${live} agent running now` : "Sessions: every agent run";
  if (requireElement("runs-pop").hidden) {
    return;
  }
  if (view === "run") {
    const listed = runs.find((run) => run.id === selected);
    if (selected && (!detail || detail.id !== selected || detail.live || listed?.live)) {
      detail = parseRun(await fetchJson(`/api/run?id=${encodeURIComponent(selected)}`));
    }
  } else if (view === "tick") {
    const lines = await fetchJson("/api/tick-log");
    tickLines = Array.isArray(lines) ? lines.map(text) : [];
  } else {
    audit = parseAudit(await fetchJson(`/api/audit?job=${encodeURIComponent(job)}`));
  }
  render();
}

function toggle(open: boolean): void {
  requireElement("runs-pop").hidden = !open;
  requireElement("runs-btn").classList.toggle("on", open);
  window.clearInterval(timer);
  if (open) {
    requireElement("wt-pop").hidden = true;
    requireElement("sync-pop").hidden = true;
    timer = window.setInterval(() => void refresh(), REFRESH_MS);
  }
  void refresh();
}

export function initRuns(): void {
  const button = requireElement("runs-btn");
  button.replaceChildren(icon("menu"), createElement("span", "wt-label", "Sessions"));
  button.onclick = () => toggle(requireElement("runs-pop").hidden === true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !requireElement("runs-pop").hidden) {
      toggle(false);
    }
  });
  void refresh();
  // Keeps the live dot on the button current while the view is closed.
  window.setInterval(() => {
    if (requireElement("runs-pop").hidden) {
      void refresh();
    }
  }, IDLE_REFRESH_MS);
}
