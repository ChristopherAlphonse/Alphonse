import { createButton, createElement, createIcon, requireElement } from "/static/lib/dom.js";
import { request } from "/static/store/payloads.js";
import {
  duration,
  parseAudit,
  parseRun,
  short,
  status,
  sumTokens,
  text,
  type AuditLine,
  type Run,
  type RunEvent,
  type Tokens,
} from "/static/board/sessions-data.js";

type View = "run" | "tick" | "audit";

const REFRESH_MS = 3000;
const IDLE_REFRESH_MS = 15_000;
const NEAR_BOTTOM_PX = 80;
const PREVIEW_CHARS = 140;
const ICON = ["M4 6h16", "M4 12h10", "M4 18h7", "M17 15l3 3-3 3"];
const STAGE_SOURCES = new Set(["stage", "probe"]);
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

function tokenChips(tokens: Tokens | null, missing: string): HTMLElement {
  const row = createElement("div", "runs-tokens");
  if (!tokens) {
    row.append(createElement("span", "", missing));
    return row;
  }
  for (const [label, value] of [
    ["In", tokens.input],
    ["Cache read", tokens.cacheRead],
    ["Cache write", tokens.cacheWrite],
    ["Out", tokens.output],
  ] as const) {
    row.append(createElement("span", "", label), createElement("b", "", short(value)));
  }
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

function section(label: string, rows: HTMLElement[]): HTMLElement[] {
  return rows.length ? [createElement("div", "runs-section", label), ...rows] : [];
}

function runRow(run: Run): HTMLElement {
  const on = view === "run" && run.id === selected;
  const row = createButton("", `runs-row${on ? " on" : ""}`, () => pick("run", run.id));
  const total = run.tokens;
  row.append(
    createElement("span", `runs-dot ${status(run).split(" ")[0] ?? ""}`),
    createElement("span", "runs-title", runTitle(run)),
    createElement(
      "small",
      "",
      [
        run.harness,
        status(run),
        duration(run),
        Object.keys(run.agents).length ? `${Object.keys(run.agents).length} workers` : "",
        total
          ? `${short(total.input + total.cacheRead + total.cacheWrite)} in · ${short(total.output)} out`
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  return row;
}

function workerRows(): HTMLElement[] {
  if (view !== "run" || !detail) {
    return [];
  }
  return Object.entries(detail.agents).map(([id, agent], index) => {
    const row = createButton("", `runs-row${agentFilter === id ? " on" : ""}`, () => {
      agentFilter = agentFilter === id ? "" : id;
      render();
    });
    row.append(
      createElement("span", `runs-dot ${agent.status === "done" ? "ok" : agent.status}`),
      createElement("span", "runs-title", `#${index + 1} ${agent.label}`),
      createElement(
        "small",
        "",
        [
          agent.status,
          agent.tokens
            ? `${short(agent.tokens.input + agent.tokens.cacheRead + agent.tokens.cacheWrite)} in · ${short(agent.tokens.output)} out`
            : "",
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    return row;
  });
}

function systemRow(label: string, target: View, hint: string): HTMLElement {
  const row = createButton("", `runs-row${view === target ? " on" : ""}`, () => pick(target));
  row.append(
    createElement("span", "runs-dot sys"),
    createElement("span", "runs-title", label),
    createElement("small", "", hint),
  );
  return row;
}

function renderList(): HTMLElement {
  const list = createElement("div", "runs-list");
  const jobs = [...new Set(runs.map((run) => run.job).filter(Boolean))];
  const select = createElement("select", "runs-job");
  select.setAttribute("aria-label", "Job");
  for (const value of ["", ...jobs]) {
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
  const head = createElement("div", "runs-head");
  head.append(
    createElement("b", "", "Sessions"),
    select,
    createElement("small", "", "Tokens, all runs shown"),
    tokenChips(sumTokens(scoped().map((run) => run.tokens)), ""),
  );
  const stageRuns = scoped().filter((run) => STAGE_SOURCES.has(run.source));
  const chatRuns = scoped().filter((run) => !STAGE_SOURCES.has(run.source));
  list.append(
    head,
    ...section("Stage agents", stageRuns.map(runRow)),
    ...section(`Workers${detail ? ` · ${runTitle(detail)}` : ""}`, workerRows()),
    ...section("Chat", chatRuns.map(runRow)),
    ...section("System", [
      systemRow("Tick log", "tick", "loop.log, the tick CLI's output"),
      systemRow("Audit events", "audit", job ? `audit.log for ${job}` : "audit.log"),
    ]),
  );
  if (!scoped().length) {
    list.append(
      createElement(
        "p",
        "runs-empty",
        "No agent runs recorded yet. They appear once tick or chat starts an agent.",
      ),
    );
  }
  return list;
}

function renderEvent(event: RunEvent, run: Run): HTMLElement {
  const agent = event.agent === "main" ? "" : (run.agents[event.agent]?.label ?? event.agent);
  const tag = agent ? createElement("span", "runs-agent", agent) : null;
  if (event.kind === "text") {
    const block = createElement("div", "runs-ev runs-text");
    block.append(...(tag ? [tag] : []), createElement("div", "", event.body));
    return block;
  }
  const block = createElement("details", `runs-ev runs-${event.kind}`);
  const summary = createElement("summary");
  const preview = event.body.split("\n").find((line) => line.trim()) ?? "";
  summary.append(
    ...(tag ? [tag] : []),
    createElement("b", "", event.kind === "tool" ? event.title || "tool" : event.kind),
    createElement("span", "", preview.slice(0, PREVIEW_CHARS)),
  );
  block.append(summary, createElement("pre", "", event.body));
  return block;
}

function runPane(): HTMLElement[] {
  if (!detail) {
    return [createElement("p", "runs-empty", "Pick a run to see what its agent did.")];
  }
  const run = detail;
  const worker = agentFilter ? run.agents[agentFilter] : undefined;
  const head = createElement("div", "runs-head");
  head.append(
    createElement("b", "", worker ? `${runTitle(run)} · ${worker.label}` : runTitle(run)),
    createElement(
      "small",
      "",
      [
        run.harness,
        run.model,
        worker?.status ?? status(run),
        duration(run),
        run.start.replace("T", " ").replace("Z", " UTC"),
      ]
        .filter(Boolean)
        .join(" · "),
    ),
    tokenChips(worker ? worker.tokens : run.tokens, `${run.harness} reports no token counts`),
  );
  const events = createElement("div", "runs-events");
  const shown = run.events.filter((event) => !agentFilter || event.agent === agentFilter);
  events.append(...shown.map((event) => renderEvent(event, run)));
  if (!shown.length) {
    events.append(
      createElement(
        "p",
        "runs-empty",
        run.live ? "Waiting for the agent's first event." : "No events recorded.",
      ),
    );
  }
  return [head, events];
}

function tickPane(): HTMLElement[] {
  const head = createElement("div", "runs-head");
  head.append(
    createElement("b", "", "Tick log"),
    createElement("small", "", "The last 400 lines of .planning/alphonse/loop.log"),
  );
  const events = createElement("div", "runs-events");
  events.append(
    createElement(
      "pre",
      "runs-log",
      tickLines.join("\n") || "loop.log is empty or missing: the tick loop has not run here.",
    ),
  );
  return [head, events];
}

function auditPane(): HTMLElement[] {
  const head = createElement("div", "runs-head");
  head.append(
    createElement("b", "", "Audit events"),
    createElement("small", "", "Who moved what, newest last"),
  );
  const events = createElement("div", "runs-events");
  for (const line of audit) {
    const row = createElement("div", "runs-audit");
    row.append(
      createElement("small", "", line.ts.replace("T", " ").replace("Z", "")),
      createElement("b", "", `${line.actor} · ${line.action}`),
      createElement("span", "", [line.job, line.detail].filter(Boolean).join(": ")),
    );
    events.append(row);
  }
  if (!audit.length) {
    events.append(createElement("p", "runs-empty", "No audit events."));
  }
  return [head, events];
}

const PANES: Record<View, () => HTMLElement[]> = { run: runPane, tick: tickPane, audit: auditPane };

function render(): void {
  const popover = requireElement("runs-pop");
  const old = popover.querySelector(".runs-events");
  const stick = !old || old.scrollHeight - old.scrollTop - old.clientHeight < NEAR_BOTTOM_PX;
  const oldTop = old?.scrollTop ?? 0;
  const open = new Set(
    [...popover.querySelectorAll(".runs-events details")].flatMap((node, index) =>
      node instanceof HTMLDetailsElement && node.open ? [index] : [],
    ),
  );
  const close = createButton("×", "runs-close", () => toggle(false));
  close.setAttribute("aria-label", "Close");
  const pane = createElement("div", "runs-detail");
  pane.append(...PANES[view]());
  popover.replaceChildren(close, renderList(), pane);
  for (const [index, node] of [...popover.querySelectorAll(".runs-events details")].entries()) {
    if (node instanceof HTMLDetailsElement && open.has(index)) {
      node.open = true;
    }
  }
  const events = popover.querySelector(".runs-events");
  if (events) {
    events.scrollTop = stick ? events.scrollHeight : oldTop;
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
  button.replaceChildren(createIcon(ICON), createElement("span", "wt-label", "Sessions"));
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
