import { createButton, createElement, createIcon, requireElement } from "/static/dom.js";
import { request } from "/static/payloads.js";

interface SyncEntry {
  ts: string;
  ok: boolean;
  output: string;
  version: string;
  restartUrl: string;
}

interface SyncStatus {
  policyCurrent: boolean;
  boardStale: boolean;
  version: string;
  log: SyncEntry[];
}

const REFRESH_MS = 30_000;
const ICONS: Record<string, readonly string[]> = {
  ok: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M8 12l3 3 5-6"],
  warn: ["M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8", "M21 3v5h-5", "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16", "M8 16H3v5"],
  bad: ["M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z", "M12 9v4", "M12 17h.01"],
};
let status: SyncStatus | null = null;
let running = false;

function parseEntry(raw: unknown): SyncEntry | null {
  if (typeof raw !== "object" || raw === null) return null;
  const entry = raw as Record<string, unknown>;
  return {
    ts: typeof entry.ts === "string" ? entry.ts : "",
    ok: entry.ok === true,
    output: typeof entry.output === "string" ? entry.output : "",
    version: typeof entry.version === "string" ? entry.version : "",
    restartUrl: typeof entry.restart_url === "string" ? entry.restart_url : "",
  };
}

function parseStatus(raw: unknown): SyncStatus | null {
  if (typeof raw !== "object" || raw === null) return null;
  const body = raw as Record<string, unknown>;
  const log = Array.isArray(body.log) ? body.log.map(parseEntry).filter((e): e is SyncEntry => e !== null) : [];
  return {
    policyCurrent: body.policy_current === true,
    boardStale: body.board_stale === true,
    version: typeof body.version === "string" ? body.version : "unknown",
    log,
  };
}

function summary(current: SyncStatus): { text: string; level: string } {
  const last = current.log.at(-1);
  if (current.boardStale || !current.policyCurrent) return { text: "Update available", level: "warn" };
  if (last && !last.ok) return { text: "Sync failed", level: "bad" };
  return { text: `Synced ${current.version}`, level: "ok" };
}

function render(): void {
  const button = requireElement("sync-btn");
  const popover = requireElement("sync-pop");
  if (!status) {
    button.hidden = true;
    return;
  }
  const { text, level } = summary(status);
  button.hidden = false;
  const label = running ? "Updating" : text;
  button.replaceChildren(createIcon(ICONS[running ? "warn" : level] ?? ICONS.ok));
  button.className = `sync-${level}${running ? " sync-spin" : ""}`;
  button.title = label;
  button.setAttribute("aria-label", label);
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

async function refresh(): Promise<void> {
  try {
    const response = await request("/api/sync");
    if (!response.ok) throw new Error(`status ${response.status}`);
    status = parseStatus(await response.json() as unknown);
  } catch {
    status = null;
  }
  render();
}

async function runSync(): Promise<void> {
  if (running) return;
  running = true;
  render();
  try {
    const response = await request("/api/sync/run", { method: "POST", body: "{}" });
    const entry = response.ok ? parseEntry(await response.json() as unknown) : null;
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

export function initSync(): void {
  requireElement("sync-btn").onclick = () => {
    const popover = requireElement("sync-pop");
    requireElement("wt-pop").hidden = true;
    popover.hidden = !popover.hidden;
  };
  void refresh();
  window.setInterval(() => void refresh(), REFRESH_MS);
}
