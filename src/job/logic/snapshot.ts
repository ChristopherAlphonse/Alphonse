import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { BROKEN_SEAL_REASON } from "../../lib/time.ts";
import type { Obj } from "../../lib/value.ts";
import { CHECKS_FILE, REPAIR_FILE, type Job, jobdir, kv } from "../state.ts";
import { savedUsage, spentText, totalUsage } from "../usage.ts";
import { prLink } from "../repo/open-pr.ts";
import { canOpenPr, needsYou, openPrPending, postState, waitingOnHuman } from "./human.ts";
import { stallOf } from "./stall.ts";
import { shownProgress } from "./tasks.ts";
import { stageSkill, workflowOf } from "./workflow.ts";

const HIDDEN = new Set([
  CHECKS_FILE,
  REPAIR_FILE,
  "build.md",
  "polish.md",
  "commit.md",
  "commit-push.md",
]);

export const jobFiles = (dir: string): string[] => {
  const out: string[] = [];
  const go = (cur: string) => {
    for (const name of readdirSync(cur)) {
      const path = join(cur, name);
      if (statSync(path).isDirectory()) {
        go(path);
      } else if (name.endsWith(".md") && !HIDDEN.has(name)) {
        out.push(relative(dir, path));
      }
    }
  };
  go(dir);
  return out.sort();
};

const reviewVerdicts = (job: Job, roundDir: string): Obj =>
  Object.fromEntries(
    job.reviewers.map((reviewer) => [
      reviewer,
      kv(join(roundDir, `review-${reviewer}.md`))["VERDICT"] ?? null,
    ]),
  );

const canReview = (job: Job): boolean =>
  workflowOf(job) === "build" &&
  job.stage === "ready" &&
  Boolean(job.tip || job.commit) &&
  job.tip !== job.base_commit &&
  !job.review_job;

export function snapshot(job: Job): Obj {
  const dir = jobdir(job.id);
  const roundDir = join(dir, `round-${job.round}`);
  const waiting = waitingOnHuman(job);
  const isStalled = !waiting && stallOf(job) !== null;
  return {
    ...Object.fromEntries(Object.entries(job)),
    kind: workflowOf(job),
    progress: shownProgress(job),
    report: kv(join(dir, job.prove ? "uat.md" : "report.md")),
    gate: kv(join(roundDir, CHECKS_FILE))["GATE"] ?? null,
    reviews: job.review ? reviewVerdicts(job, roundDir) : {},
    files: existsSync(dir) ? jobFiles(dir) : [],
    needs_human: waiting || isStalled,
    needs: needsYou(job),
    can_retry: isStalled,
    stage_skill: stageSkill(job),
    can_approve: job.stage === "spec" && waiting,
    can_commit: job.stage === "ship" && waiting,
    can_restore_audit: job.stage === "needs-human" && job.note.includes(BROKEN_SEAL_REASON),
    can_open_pr: canOpenPr(job),
    open_pr_pending: openPrPending(job),
    pr_url: prLink(job.id)?.url ?? null,
    pr_state: prLink(job.id)?.state ?? null,
    can_post: postState(job) === "ready",
    post_state: postState(job),
    can_review: canReview(job),
    spent: spentText(totalUsage(savedUsage(job.id))) || null,
  };
}
