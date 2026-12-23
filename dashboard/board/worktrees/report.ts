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
  job: { id: string; stage: string } | null;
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
    job: job ? { id: text(job["id"]), stage: text(job["stage"]) } : null,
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

/**
 * A worktree path as the popover shows it: relative to the repository root when inside it,
 * the root's folder name for the main checkout, and unchanged when elsewhere.
 *
 * @example shortPath("/work/shop/.worktrees/a", "/work/shop") // ".worktrees/a"
 */
export function shortPath(path: string, root: string): string {
  if (path === root) {
    return root.split("/").at(-1) || root;
  }
  return root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
}

const SHOWN_ELSEWHERE = new Set(["dirty"]);

/** Flags worth a column: `dirty` is dropped because the Changes column already shows it. */
export const shownFlags = (flags: readonly string[]): string[] =>
  flags.filter((flag) => !SHOWN_ELSEWHERE.has(flag));

/** "Board · Column", or just the board when the column shares its name, or "" with no place. */
export function placeText(place: { board: string; column: string } | null): string {
  if (!place) {
    return "";
  }
  return place.board === place.column ? place.board : `${place.board} · ${place.column}`;
}

export function age(days: number | null): string {
  if (days === null) {
    return "";
  }
  return days === 0 ? "today" : `${days}d ago`;
}
