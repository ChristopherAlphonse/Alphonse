import { existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { Obj } from "../../lib/value.ts";
import { CHECKS_FILE, type Job, jobdir, kv } from "../state.ts";
import { needsYou, postState, waitingOnHuman } from "./human.ts";
import { stageSkill, workflowOf } from "./workflow.ts";

const walkMd = (dir: string): string[] => {
  const out: string[] = [];
  const go = (cur: string) => {
    for (const name of readdirSync(cur)) {
      const path = join(cur, name);
      if (statSync(path).isDirectory()) {
        go(path);
      } else if (name.endsWith(".md")) {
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
  return {
    ...Object.fromEntries(Object.entries(job)),
    kind: workflowOf(job),
    report: kv(join(dir, job.prove ? "uat.md" : "report.md")),
    gate: kv(join(roundDir, CHECKS_FILE))["GATE"] ?? null,
    reviews: job.review ? reviewVerdicts(job, roundDir) : {},
    files: existsSync(dir) ? walkMd(dir) : [],
    needs_human: waiting,
    needs: needsYou(job),
    stage_skill: stageSkill(job),
    can_approve: job.stage === "spec" && waiting,
    can_commit: job.stage === "ship" && waiting,
    can_post: postState(job) === "ready",
    post_state: postState(job),
    can_review: canReview(job),
  };
}
