import { isRecord } from "@/store/payloads.ts";

export interface SyncEntry {
  ts: string;
  ok: boolean;
  output: string;
  version: string;
  restartUrl: string;
}

export interface SyncStatus {
  policyCurrent: boolean;
  boardStale: boolean;
  version: string;
  commitSubject: string;
  commitTime: string;
  log: SyncEntry[];
}

export type Mode = "current" | "outdated" | "failed" | "running" | "updated";

export const LABELS: Record<Mode, string> = {
  current: "Up to date",
  outdated: "Update now",
  failed: "Retry update",
  running: "Updating…",
  updated: "Updated",
};

function stringOr(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

export function parseEntry(raw: unknown): SyncEntry | null {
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

export function parseStatus(raw: unknown): SyncStatus | null {
  if (!isRecord(raw)) {
    return null;
  }
  const rawLog = raw["log"];
  const log = Array.isArray(rawLog)
    ? rawLog.map(parseEntry).filter((entry): entry is SyncEntry => entry !== null)
    : [];
  return {
    policyCurrent: raw["policy_current"] === true,
    boardStale: raw["board_stale"] === true,
    version: stringOr(raw["version"], "unknown"),
    commitSubject: stringOr(raw["commit_subject"], ""),
    commitTime: stringOr(raw["commit_time"], ""),
    log,
  };
}

export function commitLine(status: SyncStatus, timeZone?: string): string {
  if (!status.commitSubject) {
    return "";
  }
  const time = new Date(status.commitTime);
  const zone = timeZone ? { timeZone } : {};
  const date = Number.isNaN(time.getTime())
    ? ""
    : [
        time.toLocaleDateString("en-US", { dateStyle: "medium", ...zone }),
        time.toLocaleTimeString("en-US", { timeStyle: "short", hour12: true, ...zone }),
      ].join(", ");
  return [status.version, status.commitSubject, date].filter(Boolean).join(" · ");
}

const isOutdated = (status: SyncStatus): boolean => status.boardStale || !status.policyCurrent;

export function modeOf(status: SyncStatus, running: boolean, justUpdated: boolean): Mode {
  if (running) {
    return "running";
  }
  if (justUpdated) {
    return "updated";
  }
  const last = status.log.at(-1);
  if (last && !last.ok) {
    return "failed";
  }
  return isOutdated(status) ? "outdated" : "current";
}

export function outOfDateReasons(status: SyncStatus): string[] {
  return [
    status.policyCurrent ? "" : "the policy files for this project are out of date",
    status.boardStale ? "the board is running older code than the skill on disk" : "",
  ].filter(Boolean);
}

export function logText(log: SyncEntry[]): string {
  if (!log.length) {
    return "No sync has run yet.";
  }
  return log
    .toReversed()
    .map(
      (entry) =>
        `${entry.ts}  ${entry.ok ? "ok   " : "ERROR"}  ${entry.version}${entry.output ? `\n${entry.output}` : ""}`,
    )
    .join("\n\n");
}
