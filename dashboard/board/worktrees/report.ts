import { isRecord } from "@/store/payloads.ts";

export interface WorktreeRow {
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

export interface WorktreeReport {
  base: string;
  attention: number;
  rows: WorktreeRow[];
}

const SHORT_SHA_LENGTH = 7;
const ONE = 1;

/**
 * Text for the Worktrees button's title and accessible name, with singular forms for one.
 *
 * @example worktreesLabel(1, 1) // "1 worktree, 1 needs a look"
 */
export function worktreesLabel(total: number, attention: number): string {
  const worktrees = `${total} ${total === ONE ? "worktree" : "worktrees"}`;
  if (!attention) {
    return worktrees;
  }
  return `${worktrees}, ${attention} ${attention === ONE ? "needs" : "need"} a look`;
}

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

export function parseReport(raw: unknown): WorktreeReport | null {
  if (!isRecord(raw)) {
    return null;
  }
  const body = raw;
  const rows = Array.isArray(body["worktrees"])
    ? body["worktrees"].map(parseRow).filter((row): row is WorktreeRow => row !== null)
    : [];
  return { base: text(body["base"], "(none)"), attention: count(body["attention"]), rows };
}

export function age(days: number | null): string {
  if (days === null) {
    return "";
  }
  return days === 0 ? "today" : `${days}d ago`;
}
