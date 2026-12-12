import { createButton, createElement, createIcon, requireElement } from "/static/lib/dom.js";
import { isRecord, request } from "/static/store/payloads.js";

interface WorktreeRow {
  path: string;
  branch: string;
  head: string;
  subject: string;
  ageDays: number | null;
  dirty: number;
  ahead: number;
  behind: number;
  main: boolean;
  jobLabel: string;
  removable: boolean;
  flags: string[];
}

interface WorktreeReport {
  base: string;
  attention: number;
  rows: WorktreeRow[];
}

const SHORT_SHA_LENGTH = 7;
const REFRESH_MS = 30_000;
const BRANCH_ICON = [
  "M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  "M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  "M6 3v12",
  "M18 9a9 9 0 0 1-9 9",
];
let report: WorktreeReport | null = null;
let notice = "";
let confirming = "";

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function parseRow(raw: unknown): WorktreeRow | null {
  if (!isRecord(raw)) {
    return null;
  }
  const row = raw;
  const job = isRecord(row["job"]) ? row["job"] : null;
  return {
    path: text(row["path"]),
    branch: text(row["branch"], "(detached)"),
    head: text(row["head"]).slice(0, SHORT_SHA_LENGTH),
    subject: text(row["subject"]),
    ageDays: typeof row["age_days"] === "number" ? row["age_days"] : null,
    dirty: count(row["dirty"]),
    ahead: count(row["ahead"]),
    behind: count(row["behind"]),
    main: row["main"] === true,
    jobLabel: job ? `${text(job["id"])} (${text(job["stage"])})` : "",
    removable: row["removable"] === true,
    flags: Array.isArray(row["flags"])
      ? row["flags"].filter((flag): flag is string => typeof flag === "string")
      : [],
  };
}

function parseReport(raw: unknown): WorktreeReport | null {
  if (!isRecord(raw)) {
    return null;
  }
  const body = raw;
  const rows = Array.isArray(body["worktrees"])
    ? body["worktrees"].map(parseRow).filter((row): row is WorktreeRow => row !== null)
    : [];
  return { base: text(body["base"], "(none)"), attention: count(body["attention"]), rows };
}

function age(days: number | null): string {
  if (days === null) {
    return "";
  }
  return days === 0 ? "today" : `${days}d ago`;
}

function cell(row: HTMLTableRowElement, value: string, className = ""): void {
  row.append(createElement("td", className, value));
}

function renderRow(row: WorktreeRow): HTMLTableRowElement {
  const tr = createElement("tr", row.flags.length && !row.main ? "wt-attn" : "");
  const where = createElement("td", "wt-path");
  where.append(
    createElement("b", "", row.main ? `${row.branch} (main checkout)` : row.branch),
    createElement("small", "", row.path),
  );
  tr.append(where);
  cell(tr, row.jobLabel || (row.main ? "" : "none"));
  cell(tr, row.dirty ? `${row.dirty} changed` : "clean", row.dirty ? "wt-warn" : "");
  cell(tr, row.main ? "" : `+${row.ahead} / -${row.behind}`);
  const last = createElement("td", "wt-last");
  last.append(
    createElement("span", "", row.subject),
    createElement("small", "", `${row.head} ${age(row.ageDays)}`.trim()),
  );
  tr.append(last);
  cell(tr, row.flags.join(", "), "wt-flags");
  const action = createElement("td");
  if (row.removable) {
    const confirm = confirming === row.path;
    action.append(
      createButton(confirm ? "Confirm remove" : "Remove", "sync-run", () => {
        if (confirm) {
          void removeWorktree(row.path);
        } else {
          confirming = row.path;
          render();
        }
      }),
    );
  }
  tr.append(action);
  return tr;
}

function render(): void {
  const button = requireElement("wt-btn");
  const popover = requireElement("wt-pop");
  if (!report) {
    button.hidden = true;
    return;
  }
  button.hidden = false;
  const label = report.attention
    ? `${report.rows.length} worktrees, ${report.attention} need a look`
    : `${report.rows.length} worktrees`;
  button.replaceChildren(
    createIcon(BRANCH_ICON),
    createElement("span", "wt-label", "Worktrees"),
    createElement("span", "wt-count", String(report.rows.length)),
  );
  if (report.attention) {
    button.append(createElement("span", "wt-dot"));
  }
  button.className = report.attention ? "wt-attn-btn" : "";
  button.title = label;
  button.setAttribute("aria-label", label);
  const head = createElement(
    "p",
    "sync-head",
    `Every worktree of this repository, compared with ${report.base}. Read-only.`,
  );
  const refresh = createButton("Refresh", "sync-run", () => {
    notice = "";
    void refreshReport();
  });
  const bar = createElement("div", "wt-bar");
  bar.append(refresh, ...(notice ? [createElement("span", "sync-head", notice)] : []));
  const table = createElement("table", "wt-table");
  const header = createElement("tr");
  for (const column of ["Worktree", "Job", "State", "vs base", "Last commit", "Flags", ""]) {
    header.append(createElement("th", "", column));
  }
  table.append(header, ...report.rows.map(renderRow));
  popover.replaceChildren(head, bar, table);
}

async function refreshReport(): Promise<void> {
  try {
    const response = await request("/api/worktrees");
    if (!response.ok) {
      throw new Error(`status ${response.status}`);
    }
    report = parseReport((await response.json()) as unknown);
  } catch {
    report = null;
  }
  render();
}

async function removeWorktree(path: string): Promise<void> {
  confirming = "";
  try {
    const response = await request("/api/worktrees/remove", {
      method: "POST",
      body: JSON.stringify({ path }),
    });
    const json: unknown = response.ok ? await response.json() : {};
    const body = isRecord(json) ? json : {};
    const output = body["output"];
    if (typeof output !== "string") {
      notice = "The board did not answer.";
    } else {
      notice = body["ok"] === true ? "Removed." : `Refused: ${output}`;
    }
  } catch {
    notice = "The board did not answer.";
  }
  await refreshReport();
}

export function initWorktrees(): void {
  requireElement("wt-btn").onclick = () => {
    const popover = requireElement("wt-pop");
    requireElement("sync-pop").hidden = true;
    popover.hidden = !popover.hidden;
    if (!popover.hidden) {
      void refreshReport();
    }
  };
  void refreshReport();
  window.setInterval(() => void refreshReport(), REFRESH_MS);
}
