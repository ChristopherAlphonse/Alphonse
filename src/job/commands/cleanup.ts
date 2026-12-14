import { realpathSync } from "node:fs";
import { EXIT, need } from "../../lib/errors.ts";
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

export function cmdUnblock(jid: string): void {
  serialized(() => {
    humanOnly();
    const job = loadJob(jid);
    need(job.stage === "needs-human", `${jid} is at ${job.stage}`);
    const review = job.review;
    job.stage = resumeStage(job);
    job.polished = false;
    job.round_limit = job.round + config().max_rounds;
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
    audit("unblock", jid, `-> ${job.stage}; round limit ${job.round_limit}`);
  });
}
