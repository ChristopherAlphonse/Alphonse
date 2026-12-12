import { statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { allJobs, jobdir, type Job } from "../../job/state.ts";
import { own } from "./util.ts";

export type BoardSpec = { label: string; pick: (job: Job) => boolean };

export const BOARD_SPECS: Record<string, BoardSpec> = {
  build: { label: "Feature", pick: (job) => !job.review && !job.prove },
  review: { label: "Audit", pick: (job) => Boolean(job.review) },
  prove: { label: "Acceptance", pick: (job) => Boolean(job.prove) },
};

const BOARD_ROUTE = /^\/api\/(?<board>[a-z]+)\/(?<kind>[a-z]+)$/;
const JOB_ID = /^[a-z0-9][a-z0-9-]*$/;

export const boardRoute = (path: string): { board: string; kind: string } => {
  const { board = "", kind = "" } = BOARD_ROUTE.exec(path)?.groups ?? {};
  return { board, kind };
};

/** A job's .md file, only when the job belongs to the board and the path stays inside the job folder. */
export function jobFile(board: string, jid: string, name: string): string | null {
  if (!JOB_ID.test(jid)) {
    return null;
  }
  try {
    const pick = own(BOARD_SPECS, board)?.pick;
    if (!pick || !allJobs().some((job) => job.id === jid && pick(job))) {
      return null;
    }
    const dir = resolve(jobdir(jid));
    const path = resolve(dir, name);
    return path.startsWith(dir + sep) && path.endsWith(".md") && statSync(path).isFile()
      ? path
      : null;
  } catch {
    return null;
  }
}
