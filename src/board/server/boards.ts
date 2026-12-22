import { statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { jobDiff, mayHaveDiff } from "../../job/repo/repo.ts";
import { jobdir, loadJob, type Job } from "../../job/state.ts";
import { own } from "./util.ts";

export type BoardSpec = { label: string; pick: (job: Job) => boolean };

export const BOARD_SPECS: Record<string, BoardSpec> = {
  build: { label: "Feature", pick: (job) => !job.review && !job.prove },
  review: { label: "Code review", pick: (job) => Boolean(job.review) },
  prove: { label: "Acceptance", pick: (job) => Boolean(job.prove) },
};

const BOARD_ROUTE = /^\/api\/(?<board>[a-z]+)\/(?<kind>[a-z]+)$/;
const JOB_ID = /^[a-z0-9][a-z0-9-]*$/;

export const boardRoute = (path: string): { board: string; kind: string } => {
  const { board = "", kind = "" } = BOARD_ROUTE.exec(path)?.groups ?? {};
  return { board, kind };
};

/** The board's name for a job's diff: served read-only by the file route, never saved. */
export const DIFF_FILE = "changes.diff";

function boardJob(board: string, jid: string): Job | null {
  if (!JOB_ID.test(jid)) {
    return null;
  }
  try {
    const job = loadJob(jid);
    return own(BOARD_SPECS, board)?.pick(job) ? job : null;
  } catch {
    return null;
  }
}

/** The job's diff for a board that shows the job, or null when the board does not or there is none. */
export function boardJobDiff(board: string, jid: string): string | null {
  const job = boardJob(board, jid);
  if (!job || !mayHaveDiff(job)) {
    return null;
  }
  try {
    return jobDiff(job);
  } catch {
    return null;
  }
}

export function jobFile(board: string, jid: string, name: string): string | null {
  if (!boardJob(board, jid)) {
    return null;
  }
  try {
    const dir = resolve(jobdir(jid));
    const path = resolve(dir, name);
    const isMarkdownInJobFolder =
      path.startsWith(dir + sep) && path.endsWith(".md") && statSync(path).isFile();
    return isMarkdownInJobFolder ? path : null;
  } catch {
    return null;
  }
}
