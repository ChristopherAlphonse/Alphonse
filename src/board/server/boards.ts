import { statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { workflowOf } from "../../job/logic/workflow.ts";
import { jobdir, loadJob, type Job } from "../../job/state.ts";
import { own } from "./util.ts";

export type BoardSpec = { label: string; pick: (job: Job) => boolean };

export const BOARD_SPECS: Record<string, BoardSpec> = {
  build: { label: "Feature", pick: (job) => workflowOf(job) === "build" },
  review: { label: "Code review", pick: (job) => workflowOf(job) === "review" },
  prove: { label: "Acceptance", pick: (job) => workflowOf(job) === "prove" },
  security: { label: "Security audit", pick: (job) => workflowOf(job) === "security" },
};

const BOARD_ROUTE = /^\/api\/(?<board>[a-z]+)\/(?<kind>[a-z]+)$/;
const JOB_ID = /^[a-z0-9][a-z0-9-]*$/;

export const boardRoute = (path: string): { board: string; kind: string } => {
  const { board = "", kind = "" } = BOARD_ROUTE.exec(path)?.groups ?? {};
  return { board, kind };
};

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
