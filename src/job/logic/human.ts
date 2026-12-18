import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Obj } from "../../lib/value.ts";
import { commitTitle } from "../repo/commit-prep.ts";
import { branchHasCommit } from "../repo/repo.ts";
import {
  HUMAN_STAGES,
  type Job,
  OPEN_PR_REQUEST_FILE,
  POST_REQUEST_FILE,
  SPEC_FILE,
  fileSha,
  jobdir,
} from "../state.ts";

export const specApproved = (job: Job): boolean => {
  const spec = join(jobdir(job.id), SPEC_FILE);
  return (
    existsSync(spec) && Boolean(job.approvals.spec) && job.approvals.spec_sha === fileSha(spec)
  );
};

export function waitingOnHuman(job: Job): boolean {
  const dir = jobdir(job.id);
  const stage = job.stage;
  if (HUMAN_STAGES.has(stage)) {
    return true;
  }
  if (stage === "spec") {
    // An edited spec.md needs a new approval, so it waits on the user again.
    return existsSync(join(dir, SPEC_FILE)) && !specApproved(job);
  }
  if (stage === "ship") {
    return Boolean(commitTitle(join(dir, "pr-body.md"))) && !job.commit && !branchHasCommit(job);
  }
  return false;
}

// A finished review job moves ready -> requested (the user clicked Post comments) -> posted (the agent wrote posted.md).
export function postState(job: Job): "ready" | "requested" | "posted" | null {
  const dir = jobdir(job.id);
  if (!job.review || job.stage !== "ready" || !existsSync(join(dir, "comments.md"))) {
    return null;
  }
  if (existsSync(join(dir, "posted.md"))) {
    return "posted";
  }
  return existsSync(join(dir, POST_REQUEST_FILE)) ? "requested" : "ready";
}

const APPROVE_SPEC: Obj = {
  action: "Approve spec",
  files: "spec.md",
  why: "Nothing is built until you approve spec.md, and editing it later cancels the approval.",
  todo: "Read spec.md under Files, check its Done means line is the whole result you want, then click Approve spec.",
};

const COMMIT_LOCALLY: Obj = {
  action: "Commit locally",
  files: "pr-body.md",
  why: "The gate passed and the PR body is written; its Title line becomes the commit message. The branch still has no commit.",
  todo: "Read pr-body.md under Files, then commit the branch or click Commit locally.",
};

export function needsYou(job: Job): Obj | null {
  if (!waitingOnHuman(job)) {
    return null;
  }
  if (job.stage === "spec") {
    return { ...APPROVE_SPEC };
  }
  if (job.stage === "ship") {
    return { ...COMMIT_LOCALLY };
  }
  return {
    action: "Unblock",
    files: "blocked.md",
    why: job.note || "The job stopped and cannot continue on its own.",
    todo: " ",
  };
}

export const canOpenPr = (job: Job): boolean =>
  !job.review && Boolean(job.branch) && existsSync(join(jobdir(job.id), "pr-body.md"));

export const openPrPending = (job: Job): boolean =>
  existsSync(join(jobdir(job.id), OPEN_PR_REQUEST_FILE));
