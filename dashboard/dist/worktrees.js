// Generated from worktrees.ts by build.mjs. Do not edit.
import { createButton, createElement, createIcon, requireElement } from "/static/dom.js";
import { isRecord, request } from "/static/payloads.js";

                       
               
                 
               
                  
                         
                
                
                 
                
                   
                     
                  
 

                          
               
                    
                      
 

const REFRESH_MS = 30_000;
const BRANCH_ICON = [
  "M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  "M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  "M6 3v12",
  "M18 9a9 9 0 0 1-9 9",
];
let report                        = null;
let notice = "";
let confirming = "";

function text(value         , fallback = "")         {
  return typeof value === "string" ? value : fallback;
}

function count(value         )         {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function parseRow(raw         )                     {
  if (!isRecord(raw)) {
    return null;
  }
  const row = raw;
  const job = isRecord(row["job"]) ? row["job"] : null;
  return {
    path: text(row["path"]),
    branch: text(row["branch"], "(detached)"),
    head: text(row["head"]).slice(0, 7),
    subject: text(row["subject"]),
    ageDays: typeof row["age_days"] === "number" ? row["age_days"] : null,
    dirty: count(row["dirty"]),
    ahead: count(row["ahead"]),
    behind: count(row["behind"]),
    main: row["main"] === true,
    jobLabel: job ? `${text(job["id"])} (${text(job["stage"])})` : "",
    removable: row["removable"] === true,
    flags: Array.isArray(row["flags"])
      ? row["flags"].filter((flag)                 => typeof flag === "string")
      : [],
  };
}

function parseReport(raw         )                        {
  if (!isRecord(raw)) {
    return null;
  }
  const body = raw;
  const rows = Array.isArray(body["worktrees"])
    ? body["worktrees"].map(parseRow).filter((r)                   => r !== null)
    : [];
  return { base: text(body["base"], "(none)"), attention: count(body["attention"]), rows };
}

function age(days               )         {
  if (days === null) {
    return "";
  }
  return days === 0 ? "today" : `${days}d ago`;
}

function cell(row                     , value        , className = "")       {
  row.append(createElement("td", className, value));
}

function renderRow(row             )                      {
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

function render()       {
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
  const refresh = createButton("Refresh", "sync-run", () => void refreshReport());
  const table = createElement("table", "wt-table");
  const header = createElement("tr");
  for (const column of ["Worktree", "Job", "State", "vs base", "Last commit", "Flags", ""]) {
    header.append(createElement("th", "", column));
  }
  table.append(header, ...report.rows.map(renderRow));
  popover.replaceChildren(
    head,
    refresh,
    ...(notice ? [createElement("p", "sync-head", notice)] : []),
    table,
  );
}

async function refreshReport()                {
  try {
    const response = await request("/api/worktrees");
    if (!response.ok) {
      throw new Error(`status ${response.status}`);
    }
    report = parseReport((await response.json())           );
  } catch {
    report = null;
  }
  render();
}

async function removeWorktree(path        )                {
  confirming = "";
  try {
    const response = await request("/api/worktrees/remove", {
      method: "POST",
      body: JSON.stringify({ path }),
    });
    const json          = response.ok ? await response.json() : {};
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

export function initWorktrees()       {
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
