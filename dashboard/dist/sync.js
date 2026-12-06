// Generated from sync.ts by build.mjs. Do not edit.
import {
  createButton,
  createElement,
  createIcon,
  requireButton,
  requireElement,
} from "/static/dom.js";
import { isRecord, request } from "/static/payloads.js";

                     
             
              
                 
                  
                     
 

                      
                         
                      
                  
                   
 

const REFRESH_MS = 30_000;
                                     
const ICONS                                     = {
  ok: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M8 12l3 3 5-6"],
  warn: [
    "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8",
    "M21 3v5h-5",
    "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16",
    "M8 16H3v5",
  ],
  bad: [
    "M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
    "M12 9v4",
    "M12 17h.01",
  ],
};
let status                    = null;
let running = false;
let justUpdated = false;

                                                                      

const LABELS                       = {
  current: "Up to date",
  outdated: "Update now",
  failed: "Retry update",
  running: "Updating…",
  updated: "Updated",
};

const ICON_KEY_BY_MODE                                 = {
  outdated: "warn",
  running: "warn",
  failed: "bad",
};

function modeOf(current            )       {
  if (running) {
    return "running";
  }
  if (justUpdated) {
    return "updated";
  }
  const last = current.log.at(-1);
  if (last && !last.ok) {
    return "failed";
  }
  return summary(current).level === "warn" ? "outdated" : "current";
}

function openPopover()       {
  requireElement("wt-pop").hidden = true;
  requireElement("sync-pop").hidden = false;
}

function togglePopover()       {
  const popover = requireElement("sync-pop");
  requireElement("wt-pop").hidden = true;
  popover.hidden = !popover.hidden;
}

function stringOr(value         , fallback        )         {
  return typeof value === "string" ? value : fallback;
}

function parseEntry(raw         )                   {
  if (!isRecord(raw)) {
    return null;
  }
  return {
    ts: stringOr(raw["ts"], ""),
    ok: raw["ok"] === true,
    output: stringOr(raw["output"], ""),
    version: stringOr(raw["version"], ""),
    restartUrl: stringOr(raw["restart_url"], ""),
  };
}

function parseStatus(raw         )                    {
  if (!isRecord(raw)) {
    return null;
  }
  const rawLog = raw["log"];
  const log = Array.isArray(rawLog)
    ? rawLog.map(parseEntry).filter((e)                 => e !== null)
    : [];
  return {
    policyCurrent: raw["policy_current"] === true,
    boardStale: raw["board_stale"] === true,
    version: stringOr(raw["version"], "unknown"),
    log,
  };
}

function summary(current            )                                  {
  const last = current.log.at(-1);
  if (current.boardStale || !current.policyCurrent) {
    return { text: "Update available", level: "warn" };
  }
  if (last && !last.ok) {
    return { text: "Sync failed", level: "bad" };
  }
  return { text: `Synced ${current.version}`, level: "ok" };
}

function render()       {
  const button = requireButton("sync-btn");
  const popover = requireElement("sync-pop");
  if (!status) {
    button.hidden = true;
    return;
  }
  const mode = modeOf(status);
  const visible = LABELS[mode];
  const spoken = mode === "current" ? `Up to date with skill ${status.version}` : visible;
  const iconKey = ICON_KEY_BY_MODE[mode] ?? "ok";
  button.hidden = false;
  button.replaceChildren(
    createIcon(ICONS[iconKey]),
    ...(visible ? [createElement("span", "sync-label", visible)] : []),
  );
  button.className = `sync-${mode}`;
  button.title = spoken;
  button.setAttribute("aria-label", spoken);
  button.setAttribute("aria-live", "polite");
  button.disabled = mode === "running";
  button.onclick = mode === "outdated" || mode === "failed" ? () => void runSync() : togglePopover;
  const reasons = [
    status.policyCurrent ? "" : "the policy files for this project are out of date",
    status.boardStale ? "the board is running older code than the skill on disk" : "",
  ].filter(Boolean);
  const head = createElement(
    "p",
    "sync-head",
    reasons.length
      ? `Out of date: ${reasons.join("; ")}.`
      : `Up to date with skill ${status.version}.`,
  );
  const run = createButton(running ? "Updating…" : "Update now", "sync-run", () => void runSync());
  run.disabled = running;
  const log = createElement(
    "pre",
    "sync-log",
    status.log.length
      ? status.log
          .slice()
          .reverse()
          .map(
            (e) =>
              `${e.ts}  ${e.ok ? "ok   " : "ERROR"}  ${e.version}${e.output ? `\n${e.output}` : ""}`,
          )
          .join("\n\n")
      : "No sync has run yet.",
  );
  popover.replaceChildren(head, run, log);
}

async function refresh()                {
  try {
    const response = await request("/api/sync");
    if (!response.ok) {
      throw new Error(`status ${response.status}`);
    }
    status = parseStatus((await response.json())           );
  } catch {
    status = null;
  }
  render();
}

async function runSync()                {
  if (running) {
    return;
  }
  running = true;
  render();
  try {
    const response = await request("/api/sync/run", { method: "POST", body: "{}" });
    const entry = response.ok ? parseEntry((await response.json())           ) : null;
    if (entry?.restartUrl) {
      requireElement("meta").textContent = "board updated, moving to the new one";
      window.setTimeout(() => {
        window.location.href = entry.restartUrl;
      }, 1500);
      return;
    }
  } catch {
    // the status refresh below shows what the log recorded
  }
  running = false;
  await refresh();
  const last = status?.log.at(-1);
  if (last && !last.ok) {
    openPopover();
    return;
  }
  justUpdated = true;
  render();
  window.setTimeout(() => {
    justUpdated = false;
    render();
  }, 3000);
}

function closePopovers()       {
  requireElement("sync-pop").hidden = true;
  requireElement("wt-pop").hidden = true;
}

export function initSync()       {
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closePopovers();
    }
  });
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Node)) {
      return;
    }
    const inside = ["sync-pop", "wt-pop", "sync-btn", "wt-btn"].some((id) =>
      requireElement(id).contains(target),
    );
    if (!inside) {
      closePopovers();
    }
  });
  void refresh();
  window.setInterval(() => void refresh(), REFRESH_MS);
}
