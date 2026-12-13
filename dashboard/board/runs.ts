import { createButton, createElement, createIcon, requireElement } from "/static/lib/dom.js";
import { isRecord, request } from "/static/store/payloads.js";

interface Tokens {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

interface RunEvent {
  agent: string;
  kind: string;
  title: string;
  body: string;
}

interface Run {
  id: string;
  source: string;
  harness: string;
  job: string;
  stage: string;
  start: string;
  end: string;
  exit: number | null;
  live: boolean;
  model: string;
  tokens: Tokens | null;
  agents: Record<string, string>;
  events: RunEvent[];
}

const REFRESH_MS = 3000;
const NEAR_BOTTOM_PX = 80;
const PREVIEW_CHARS = 140;
const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const THOUSAND = 1000;
const MILLION = 1_000_000;
const RUNS_ICON = ["M4 6h16", "M4 12h10", "M4 18h7", "M17 15l3 3-3 3"];
let runs: Run[] = [];
let selected = "";
let detail: Run | null = null;
let agentFilter = "";
let timer = 0;

const text = (value: unknown): string => (typeof value === "string" ? value : "");
const count = (value: unknown): number => (typeof value === "number" ? value : 0);

function parseTokens(raw: unknown): Tokens | null {
  return isRecord(raw)
    ? {
        input: count(raw["input"]),
        cacheRead: count(raw["cacheRead"]),
        cacheWrite: count(raw["cacheWrite"]),
        output: count(raw["output"]),
      }
    : null;
}

function parseRun(raw: unknown): Run | null {
  if (!isRecord(raw)) {
    return null;
  }
  const agents = isRecord(raw["agents"]) ? raw["agents"] : {};
  const events = Array.isArray(raw["events"]) ? raw["events"] : [];
  return {
    id: text(raw["id"]),
    source: text(raw["source"]),
    harness: text(raw["harness"]),
    job: text(raw["job"]),
    stage: text(raw["stage"]),
    start: text(raw["start"]),
    end: text(raw["end"]),
    exit: typeof raw["exit"] === "number" ? raw["exit"] : null,
    live: raw["live"] === true,
    model: text(raw["model"]),
    tokens: parseTokens(raw["tokens"]),
    agents: Object.fromEntries(Object.entries(agents).map(([id, label]) => [id, text(label)])),
    events: events.filter(isRecord).map((event) => ({
      agent: text(event["agent"]),
      kind: text(event["kind"]),
      title: text(event["title"]),
      body: text(event["body"]),
    })),
  };
}

function short(value: number): string {
  if (value >= MILLION) {
    return `${(value / MILLION).toFixed(1)}M`;
  }
  return value >= THOUSAND ? `${Math.round(value / THOUSAND)}k` : String(value);
}

function duration(run: Run): string {
  const start = Date.parse(run.start);
  const end = run.end ? Date.parse(run.end) : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return "";
  }
  const seconds = Math.max(0, Math.round((end - start) / MS_PER_SECOND));
  const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
  return minutes ? `${minutes}m ${seconds % SECONDS_PER_MINUTE}s` : `${seconds}s`;
}

function title(run: Run): string {
  if (run.source === "stage") {
    return `${run.job} · ${run.stage}`;
  }
  return run.job ? `${run.source} · ${run.job}` : run.source;
}

function status(run: Run): string {
  if (run.live) {
    return "live";
  }
  if (run.exit === null) {
    return "stopped";
  }
  return run.exit === 0 ? "ok" : `exit ${run.exit}`;
}

function tokenChips(tokens: Tokens | null, harness: string): HTMLElement {
  const row = createElement("div", "runs-tokens");
  if (!tokens) {
    row.append(createElement("span", "", `${harness} reports no token counts`));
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

function totals(): Tokens {
  return runs.reduce<Tokens>(
    (sum, run) => ({
      input: sum.input + (run.tokens?.input ?? 0),
      cacheRead: sum.cacheRead + (run.tokens?.cacheRead ?? 0),
      cacheWrite: sum.cacheWrite + (run.tokens?.cacheWrite ?? 0),
      output: sum.output + (run.tokens?.output ?? 0),
    }),
    { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
  );
}

function renderList(): HTMLElement {
  const list = createElement("div", "runs-list");
  const head = createElement("div", "runs-head");
  head.append(
    createElement("b", "", `Runs (${runs.length})`),
    createElement("small", "", "Tokens across these runs"),
    tokenChips(totals(), ""),
  );
  list.append(head);
  if (!runs.length) {
    list.append(
      createElement(
        "p",
        "runs-empty",
        "No agent runs recorded yet. They appear here once tick or chat starts an agent.",
      ),
    );
  }
  for (const run of runs) {
    const row = createButton("", `runs-row${run.id === selected ? " on" : ""}`, () => {
      selected = run.id;
      agentFilter = "";
      void refreshDetail(true);
    });
    const subagents = Object.keys(run.agents).length;
    row.append(
      createElement("span", `runs-dot ${status(run).split(" ")[0] ?? ""}`),
      createElement("span", "runs-title", title(run)),
      createElement(
        "small",
        "",
        [
          run.harness,
          status(run),
          duration(run),
          subagents ? `${subagents} subagents` : "",
          run.tokens
            ? `${short(run.tokens.input + run.tokens.cacheRead + run.tokens.cacheWrite)} in · ${short(run.tokens.output)} out`
            : "",
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    list.append(row);
  }
  return list;
}

function renderEvent(event: RunEvent, run: Run): HTMLElement {
  const agent = event.agent === "main" ? "" : (run.agents[event.agent] ?? event.agent);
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

function renderDetail(): HTMLElement {
  const pane = createElement("div", "runs-detail");
  if (!detail) {
    pane.append(createElement("p", "runs-empty", "Pick a run to see what its agent did."));
    return pane;
  }
  const run = detail;
  const head = createElement("div", "runs-head");
  head.append(
    createElement("b", "", title(run)),
    createElement(
      "small",
      "",
      [
        run.harness,
        run.model,
        status(run),
        duration(run),
        run.start.replace("T", " ").replace("Z", " UTC"),
      ]
        .filter(Boolean)
        .join(" · "),
    ),
    tokenChips(run.tokens, run.harness),
  );
  const chips = createElement("div", "runs-chips");
  for (const [id, label] of [["", "All"], ["main", "Main agent"], ...Object.entries(run.agents)]) {
    chips.append(
      createButton(label ?? id ?? "", agentFilter === id ? "on" : "", () => {
        agentFilter = id ?? "";
        render();
      }),
    );
  }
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
  pane.append(head, ...(Object.keys(run.agents).length ? [chips] : []), events);
  return pane;
}

function render(): void {
  const popover = requireElement("runs-pop");
  const oldEvents = popover.querySelector(".runs-events");
  const stick =
    !oldEvents ||
    oldEvents.scrollHeight - oldEvents.scrollTop - oldEvents.clientHeight < NEAR_BOTTOM_PX;
  const oldTop = oldEvents?.scrollTop ?? 0;
  const openTools = new Set(
    [...popover.querySelectorAll(".runs-events details")].flatMap((node, index) =>
      node instanceof HTMLDetailsElement && node.open ? [index] : [],
    ),
  );
  const close = createButton("×", "runs-close", () => toggle(false));
  close.setAttribute("aria-label", "Close");
  popover.replaceChildren(close, renderList(), renderDetail());
  const events = popover.querySelector(".runs-events");
  for (const [index, node] of [...popover.querySelectorAll(".runs-events details")].entries()) {
    if (node instanceof HTMLDetailsElement && openTools.has(index)) {
      node.open = true;
    }
  }
  if (events) {
    events.scrollTop = stick ? events.scrollHeight : oldTop;
  }
}

async function fetchJson(path: string): Promise<unknown> {
  const response = await request(path);
  return response.ok ? ((await response.json()) as unknown) : null;
}

async function refreshDetail(reset = false): Promise<void> {
  if (!selected) {
    detail = null;
  } else {
    try {
      detail = parseRun(await fetchJson(`/api/run?id=${encodeURIComponent(selected)}`));
    } catch {
      detail = null;
    }
  }
  if (reset) {
    requireElement("runs-pop").querySelector(".runs-events")?.remove();
  }
  render();
}

async function refresh(): Promise<void> {
  try {
    const body = await fetchJson("/api/runs");
    runs = Array.isArray(body) ? body.map(parseRun).filter((run): run is Run => run !== null) : [];
  } catch {
    runs = [];
  }
  selected ||= runs[0]?.id ?? "";
  const button = requireElement("runs-btn");
  const live = runs.filter((run) => run.live).length;
  button.classList.toggle("runs-live", live > 0);
  button.title = live ? `${live} agent running now` : "Agent runs";
  if (
    !detail ||
    detail.id !== selected ||
    detail.live ||
    runs.find((run) => run.id === selected)?.live
  ) {
    await refreshDetail();
  } else {
    render();
  }
}

function toggle(open: boolean): void {
  const popover = requireElement("runs-pop");
  popover.hidden = !open;
  window.clearInterval(timer);
  if (open) {
    requireElement("wt-pop").hidden = true;
    requireElement("sync-pop").hidden = true;
    void refresh();
    timer = window.setInterval(() => void refresh(), REFRESH_MS);
  }
}

export function initRuns(): void {
  const button = requireElement("runs-btn");
  button.replaceChildren(createIcon(RUNS_ICON), createElement("span", "wt-label", "Runs"));
  button.onclick = () => toggle(requireElement("runs-pop").hidden === true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !requireElement("runs-pop").hidden) {
      toggle(false);
    }
  });
}
