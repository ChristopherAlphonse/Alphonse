import { Refused, die, need } from "../../lib/errors.ts";
import { auditProblems } from "../logic/audit-check.ts";
import { enforce } from "../logic/enforce.ts";
import { waitingOnHuman } from "../logic/human.ts";
import { justify } from "../logic/justify.ts";
import { justifyReview } from "../logic/justify-review.ts";
import { compOf, transitions, workflowOf } from "../logic/workflow.ts";
import { canSendBack } from "../pipeline/pipeline.ts";
import {
  buildFiles,
  detectStackFiles,
  releaseWorktree,
  reviewFiles,
  switchToJobBranch,
} from "../repo/repo.ts";
import {
  EXTRA_REVIEWERS,
  type Job,
  TERMINAL,
  audit,
  baseReviewers,
  dropGateLogs,
  isAudit,
  loadJob,
  now,
  repoOf,
  saveJob,
} from "../state.ts";
import { announceBoard, serialized } from "./shared.ts";

// Tried last to first: a forward move wins, needs-human is the last resort.
const AUTO_LAST = ["repair", "build", "rejected", "needs-human"];

export function cmdStack(jid: string): void {
  serialized(() => {
    const job = loadJob(jid);
    job.stack = detectStackFiles(job.review ? reviewFiles(job) : buildFiles(job));
    saveJob(job);
    console.log(job.stack.join(","));
  });
}

function applyMove(jid: string, to: string): void {
  const job = loadJob(jid);
  enforce(job);
  const cur = job.stage;
  need(!TERMINAL.has(cur) && cur !== "needs-human", `${jid} is ${cur}, only the user can move it`);
  need(transitions(job)[cur]?.has(to), `${cur} -> ${to} is not a legal move`);
  const real = workflowOf(job) === "build" ? justify(job, cur, to) : justifyReview(job, cur, to);
  if (real === "needs-human") {
    // Unblock resumes a custom stage where it parked, but work it sent back still has to be rebuilt.
    const isSentBack = to === "build" && cur in compOf(job).custom;
    job.parked_from = isSentBack ? to : cur;
  }
  job.stage = real;
  delete job.outcome;
  if (cur === "build" && job.worktree) {
    job.stack = detectStackFiles(buildFiles(job));
  }
  if (TERMINAL.has(real)) {
    job.ended = now();
  }
  saveJob(job);
  audit("advance", jid, `${cur} -> ${real}`);
  if (TERMINAL.has(real)) {
    dropGateLogs(jid);
    releaseWorktree(job);
    saveJob(job);
    const notSwitched =
      real === "ready" && !job.worktree && switchToJobBranch(repoOf(job), job.branch, job.target);
    if (notSwitched) {
      console.error(notSwitched);
    }
  }
  console.log(
    `${jid}: ${cur} -> ${real}${real === to ? "" : ` (${real === "needs-human" ? "round limit hit" : "nothing to polish"})`}`,
  );
  if (waitingOnHuman(job)) {
    announceBoard();
  }
}

const autoRank = (to: string): number => AUTO_LAST.indexOf(to) + 1;

function autoMove(jid: string): void {
  const cur = loadJob(jid).stage;
  const legal = [...(transitions(loadJob(jid))[cur] ?? [])].sort(
    (left, right) => autoRank(left) - autoRank(right),
  );
  let first: Refused | null = null;
  for (const to of legal) {
    try {
      applyMove(jid, to);
      return;
    } catch (err) {
      if (!(err instanceof Refused)) {
        throw err;
      }
      first ??= err;
    }
  }
  die(first?.message ?? `${cur} has no legal move`);
}

export function cmdAdvance(jid: string, to: string): void {
  serialized(() => {
    if (to === "auto") {
      autoMove(jid);
      return;
    }
    applyMove(jid, to);
  });
}

export function cmdRoute(jid: string, extras: string): void {
  serialized(() => {
    const job = loadJob(jid);
    const names = extras.split(",").filter(Boolean);
    const bad = names.filter((name) => !EXTRA_REVIEWERS.has(name));
    need(
      !bad.length,
      `unknown reviewers [${bad
        .sort()
        .map((name) => `'${name}'`)
        .join(", ")}]`,
    );
    job.reviewers = [...new Set([...baseReviewers(job), ...names.sort()])];
    saveJob(job);
    audit("route", jid, job.reviewers.join(","));
    console.log(job.reviewers.join(","));
  });
}

const STATUSES: Record<string, string[]> = {
  build: ["READY", "BLOCKED"],
  repair: ["READY", "REWORK", "BLOCKED"],
  polish: ["DONE", "REWORK"],
};

const CITED_LINE = /[^\s`:]+:\d+/;

function allowedStatuses(job: Job): string[] {
  const { custom, order } = compOf(job);
  if (!(job.stage in custom)) {
    return STATUSES[job.stage] ?? [];
  }
  return canSendBack(order, job.stage) ? ["READY", "REWORK", "BLOCKED"] : ["READY", "BLOCKED"];
}

export function cmdStatus(jid: string, status: string, ...why: string[]): void {
  serialized(() => {
    const job = loadJob(jid);
    const allowed = allowedStatuses(job);
    const reason = why.join(" ").trim();
    need(allowed.length, `${job.stage} reports its outcome in its own file, not with job status`);
    need(allowed.includes(status), `${job.stage} takes ${allowed.join(" or ")}`);
    const needsCitation = status === "REWORK" && job.stage in compOf(job).custom;
    need(
      !needsCitation || CITED_LINE.test(reason),
      "REWORK needs the finding's path:line and what is wrong, such as `REWORK src/cart.ts:42 the total skips tax`. With no verified blocker or major finding, report READY",
    );
    job.outcome = { stage: job.stage, status, why: reason };
    saveJob(job);
    audit("status", jid, `${job.stage} ${status}${job.outcome.why ? `: ${job.outcome.why}` : ""}`);
  });
}

/** Lists everything that would stop a security audit leaving its stage, so its agent can fix the file first. */
export function cmdAuditCheck(jid: string): void {
  const job = loadJob(jid);
  need(isAudit(job), `${jid} is not a security audit`);
  const problems = auditProblems(job);
  need(!problems.length, `${job.stage} is not ready:\n${problems.join("\n")}`);
  console.log(`ok: ${job.stage} may move on`);
}

export function cmdProgress(jid: string, done: string, total: string): void {
  serialized(() => {
    need(/^\d+$/.test(done) && /^\d+$/.test(total), "progress takes two whole numbers");
    const job = loadJob(jid);
    job.progress = [Number(done), Number(total)];
    saveJob(job);
    audit("progress", jid, `${done}/${total}`);
  });
}
