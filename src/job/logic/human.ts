import { existsSync } from "node:fs";
import { join } from "node:path";
import { gitLinkProblem } from "../../lib/host-git.ts";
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
import { INVESTIGATE_STAGE, QUESTIONS_FILE } from "./audit-settle.ts";
import { stallOf } from "./stall.ts";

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
    const hasTitle = Boolean(commitTitle(join(dir, "pr-body.md")));
    const isLinkIntact = !gitLinkProblem(job.worktree ?? "");
    return isLinkIntact && hasTitle && !job.commit && !branchHasCommit(job);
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
  why: "Nothing is built until you approve spec.md. Editing it later cancels the approval.",
  todo: "Check its Done means line is the result you want.",
};

const COMMIT_LOCALLY: Obj = {
  action: "Commit locally",
  files: "pr-body.md",
  why: "Checks passed. The Title line of pr-body.md becomes the commit message.",
  todo: "Read pr-body.md, then commit.",
};

const ANSWER_QUESTIONS: Obj = {
  action: "Continue the audit",
  files: QUESTIONS_FILE,
  why: "The audit needs facts that are not in the code, such as a production setting.",
  todo: "Fill in the Answer lines in questions.md, save, then continue. A blank answer counts as unsafe and gets a planned fix.",
};

const hasQuestions = (job: Job): boolean =>
  job.parked_from === INVESTIGATE_STAGE && existsSync(join(jobdir(job.id), QUESTIONS_FILE));

function tryAgain(job: Job): Obj | null {
  const stall = stallOf(job);
  return (
    stall && {
      action: "Try again",
      files: "",
      why: `The ${stall.stage} stage stopped making progress: ${stall.reason}`,
      todo: "Fix the reason above first if it is yours to fix, then run the stage again.",
    }
  );
}

export function needsYou(job: Job): Obj | null {
  if (!waitingOnHuman(job)) {
    return tryAgain(job);
  }
  if (job.stage === "spec") {
    return { ...APPROVE_SPEC };
  }
  if (job.stage === "ship") {
    return { ...COMMIT_LOCALLY };
  }
  // A note means the engine parked the job for its own reason, which matters more than the questions.
  if (hasQuestions(job) && !job.note) {
    return { ...ANSWER_QUESTIONS };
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
