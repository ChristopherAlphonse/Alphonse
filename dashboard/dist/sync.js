// Generated from sync.ts by build.mjs. Do not edit.
import { createButton, createElement, requireElement } from "/static/dom.js";
import { request } from "/static/payloads.js";

                     
             
              
                 
                  
                     
 

                      
                         
                      
                  
                   
 

const REFRESH_MS = 30_000;
let status                    = null;
let running = false;

function parseEntry(raw         )                   {
  if (typeof raw !== "object" || raw === null) return null;
  const entry = raw                           ;
  return {
    ts: typeof entry.ts === "string" ? entry.ts : "",
    ok: entry.ok === true,
    output: typeof entry.output === "string" ? entry.output : "",
    version: typeof entry.version === "string" ? entry.version : "",
    restartUrl: typeof entry.restart_url === "string" ? entry.restart_url : "",
  };
}

function parseStatus(raw         )                    {
  if (typeof raw !== "object" || raw === null) return null;
  const body = raw                           ;
  const log = Array.isArray(body.log) ? body.log.map(parseEntry).filter((e)                 => e !== null) : [];
  return {
    policyCurrent: body.policy_current === true,
    boardStale: body.board_stale === true,
    version: typeof body.version === "string" ? body.version : "unknown",
    log,
  };
}

function summary(current            )                                  {
  const last = current.log.at(-1);
  if (current.boardStale || !current.policyCurrent) return { text: "Update available", level: "warn" };
  if (last && !last.ok) return { text: "Sync failed", level: "bad" };
  return { text: `Synced ${current.version}`, level: "ok" };
}

function render()       {
  const button = requireElement("sync-btn");
  const popover = requireElement("sync-pop");
  if (!status) {
    button.hidden = true;
    return;
  }
  const { text, level } = summary(status);
  button.hidden = false;
  button.textContent = running ? "Updating…" : text;
  button.className = `sync-${level}`;
  const reasons = [
    status.policyCurrent ? "" : "the policy files for this project are out of date",
    status.boardStale ? "the board is running older code than the skill on disk" : "",
  ].filter(Boolean);
  const head = createElement("p", "sync-head", reasons.length ? `Out of date: ${reasons.join("; ")}.` : `Up to date with skill ${status.version}.`);
  const run = createButton(running ? "Updating…" : "Update now", "sync-run", () => void runSync());
  run.disabled = running;
  const log = createElement("pre", "sync-log", status.log.length
    ? status.log.slice().reverse().map((e) => `${e.ts}  ${e.ok ? "ok   " : "ERROR"}  ${e.version}${e.output ? `\n${e.output}` : ""}`).join("\n\n")
    : "No sync has run yet.");
  popover.replaceChildren(head, run, log);
}

async function refresh()                {
  try {
    const response = await request("/api/sync");
    if (!response.ok) throw new Error(`status ${response.status}`);
    status = parseStatus(await response.json()           );
  } catch {
    status = null;
  }
  render();
}

async function runSync()                {
  if (running) return;
  running = true;
  render();
  try {
    const response = await request("/api/sync/run", { method: "POST", body: "{}" });
    const entry = response.ok ? parseEntry(await response.json()           ) : null;
    if (entry?.restartUrl) {
      requireElement("meta").textContent = "board updated, moving to the new one";
      window.setTimeout(() => { window.location.href = entry.restartUrl; }, 1500);
      return;
    }
  } catch {
    // the status refresh below shows what the log recorded
  }
  running = false;
  await refresh();
}

export function initSync()       {
  requireElement("sync-btn").onclick = () => {
    const popover = requireElement("sync-pop");
    requireElement("wt-pop").hidden = true;
    popover.hidden = !popover.hidden;
  };
  void refresh();
  window.setInterval(() => void refresh(), REFRESH_MS);
}
