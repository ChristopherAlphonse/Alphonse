import { realpathSync } from "node:fs";
import { EXIT, need } from "../../lib/errors.ts";
import { integrityProblems } from "../logic/integrity.ts";
import { specApproved } from "../logic/human.ts";
import { clearStall, stallOf } from "../logic/stall.ts";
import { compOf } from "../logic/workflow.ts";
import {
  archiveJob,
  branchLanded,
  dropMergedBranch,
  git,
  releaseHooks,
  releaseWorktree,
  worktreeDirs,
} from "../repo/repo.ts";
import {
  type Job,
  ROOT,
  TERMINAL,
  allJobs,
  audit,
  auditLines,
  dropGateLogs,
  config,
  loadJob,
  now,
  saveJob,
} from "../state.ts";
import { humanOnly, serialized } from "./shared.ts";

const RESET_ERROR_CHARS = 300;

export function cmdPrune(): void {
  serialized(() => {
    for (const job of allJobs()) {
      if (!TERMINAL.has(job.stage)) {
        continue;
      }
      if (job.worktree) {
        releaseWorktree(job);
        saveJob(job);
      }
      if (!job.worktree) {
        const landed = job.stage === "ready" && job.branch && branchLanded(job);
        dropMergedBranch(job);
        if (landed) {
          archiveJob(job);
        }
      }
    }
    const remaining = allJobs();
    for (const repo of new Set(remaining.map((other) => other.repo ?? ROOT))) {
      git(["worktree", "prune"], repo);
    }
    const real = (path: string) => {
      try {
        return realpathSync(path);
      } catch {
        return path;
      }
    };
    const owners = new Map(
      remaining
        .filter((other) => other.worktree)
        .map((other) => [real(other.worktree ?? ""), other]),
    );
    for (const wt of worktreeDirs()) {
      const job = owners.get(real(wt));
      if (!job) {
        console.error(
          `kept ${wt}: no job owns it. Remove it yourself with \`git worktree remove ${wt}\``,
        );
      } else if (!TERMINAL.has(job.stage)) {
        console.error(`kept ${wt}: job ${job.id} is still at ${job.stage}`);
      }
    }
  });
}

export function cmdArchiveFinished(): void {
  serialized(() => {
    for (const job of allJobs().filter((one) => TERMINAL.has(one.stage))) {
      if (job.worktree) {
        releaseWorktree(job);
        saveJob(job);
      }
      archiveJob(job);
    }
  });
}

export function cmdRetire(jid: string): void {
  serialized(() => {
    const job = loadJob(jid);
    const cur = job.stage;
    need(!TERMINAL.has(cur), `${jid} is already ${cur}`);
    job.stage = "rejected";
    job.ended = now();
    saveJob(job);
    audit("retire", jid, `${cur} -> rejected`);
    dropGateLogs(jid);
    releaseWorktree(job);
    saveJob(job);
    console.log(`${jid}: ${cur} -> rejected`);
  });
}

function resumeStage(job: Job): string {
  const parked = job.parked_from || "";
  if (parked in compOf(job).custom) {
    return parked;
  }
  if (job.review) {
    return parked || "scope";
  }
  return job.prove ? parked || "prove" : "build";
}

type PlannedRow = { action: string; detail: string };

const SPEC_FIX_HINT = "\nIf spec.md changed since approval, approve the spec again.";

function specRerecord(job: Job): PlannedRow[] {
  const hasHumanApproval = auditLines().some(
    (entry) =>
      entry["job"] === job.id && entry["action"] === "approve" && entry["actor"] === "human",
  );
  const lost = Boolean(job.approvals.spec) && specApproved(job) && !hasHumanApproval;
  return lost
    ? [
        {
          action: "approve",
          detail: `spec re-recorded at unblock; job.json approved ${job.approvals.spec}`,
        },
      ]
    : [];
}

/** Releases a job the loop held for making no progress, so its stage runs again. */
export function cmdRetry(jid: string): void {
  serialized(() => {
    humanOnly();
    const stall = stallOf(loadJob(jid));
    need(stall, `${jid} is not stalled`);
    clearStall(jid);
    audit("retry", jid, stall.stage);
  });
}

export function cmdUnblock(jid: string): void {
  serialized(() => {
    humanOnly();
    const job = loadJob(jid);
    need(job.stage === "needs-human", `${jid} is at ${job.stage}`);
    const review = job.review;
    const { review: _reviewed, ...unreviewed } = job;
    const resumed = { ...unreviewed, stage: resumeStage(job) };
    const roundLimit = job.round + config().max_rounds;
    const rows: PlannedRow[] = [
      ...specRerecord(job),
      { action: "unblock", detail: `-> ${resumed.stage}; round limit ${roundLimit}` },
    ];
    const planned = rows.map((row) => ({ actor: "human", job: jid, ...row }));
    const problems = integrityProblems(resumed, [...auditLines(), ...planned]);
    need(!problems.length, `${jid} would be parked again:\n${problems.join("\n")}${SPEC_FIX_HINT}`);
    job.stage = resumed.stage;
    job.polished = false;
    job.round_limit = roundLimit;
    job.note = "";
    if (job.worktree) {
      if (review) {
        const res = git(["reset", "--hard", review.head], job.worktree);
        need(
          res.code === EXIT.ok,
          `could not restore the reviewed commit: ${res.stderr.trim().slice(-RESET_ERROR_CHARS)}`,
        );
      }
      releaseHooks(job);
      job.tip = git(["rev-parse", "HEAD"], job.worktree).stdout.trim();
    }
    saveJob(job);
    for (const row of rows) {
      audit(row.action, jid, row.detail);
    }
  });
}
