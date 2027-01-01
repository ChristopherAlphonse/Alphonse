import { join } from "node:path";
import { need } from "../../lib/errors.ts";
import { fingerprint } from "../repo/repo.ts";
import { BUILD_REVIEW_FILE, CHECKS_FILE, type Job, addLesson, kv } from "../state.ts";
import { type Finding, reviewFindings } from "./findings.ts";
import { type Justify, bumpRound } from "./justify-stages.ts";

function blockingFindings(job: Job, path: string): Finding[] {
  const blocking = reviewFindings(path).filter((finding) => finding.blocks);
  const earlier = job.review_blockers ?? [];
  if (!earlier.length) {
    need(
      blocking.length,
      "VERDICT: CHANGES needs a finding like `- [blocker] path:line ... VERIFIED (read)` (or VERIFIED (ran)). Minor and [ASSUMPTION] findings are notes: write VERDICT: PASS",
    );
    return blocking;
  }
  const seen = new Set(earlier.map((blocker) => blocker.file));
  const unfixed = blocking.filter((finding) => seen.has(finding.file));
  need(
    unfixed.length,
    "this is a re-review: only an earlier blocking finding that is still not fixed can send the job back. New findings are notes for the PR body, so write VERDICT: PASS",
  );
  return unfixed;
}

function sendBack(job: Job, dir: string): string {
  const blocking = blockingFindings(job, join(dir, BUILD_REVIEW_FILE));
  job.review_blockers = [
    ...(job.review_blockers ?? []),
    ...blocking.map((finding) => ({ file: finding.file, text: finding.text })),
  ];
  addLesson(
    job.id,
    `Round ${job.round}: build-review sent it back`,
    blocking.map((finding) => finding.text),
  );
  return bumpRound(job);
}

// One reviewer, no reconcile or verify: only a verified blocker or major finding can send the job back.
export const fromBuildReview: Justify = (job, dir, roundDir, to) => {
  const verdict = kv(join(dir, BUILD_REVIEW_FILE))["VERDICT"];
  if (to === "needs-human") {
    need(verdict === "BLOCKED", `${BUILD_REVIEW_FILE} needs VERDICT: BLOCKED`);
    return to;
  }
  const gated = kv(join(roundDir, CHECKS_FILE))["TREE"];
  const wt = job.worktree;
  if (wt && gated && fingerprint(wt) !== gated) {
    job.note = "build-review changed the worktree, and a reviewer never edits code";
    return "needs-human";
  }
  if (to === "build") {
    need(verdict === "CHANGES", `${BUILD_REVIEW_FILE} needs VERDICT: CHANGES`);
    return sendBack(job, dir);
  }
  if (verdict === "CHANGES") {
    // Refuses with what the findings lack, which the line below would hide.
    blockingFindings(job, join(dir, BUILD_REVIEW_FILE));
  }
  need(verdict === "PASS", `${BUILD_REVIEW_FILE} needs VERDICT: PASS, CHANGES or BLOCKED`);
  return to;
};
