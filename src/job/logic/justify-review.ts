import { existsSync } from "node:fs";
import { join } from "node:path";
import { need } from "../../lib/errors.ts";
import { type Job, isAudit, jobdir, kv } from "../state.ts";
import { needAuditEvidence } from "./audit-check.ts";
import { fromCustom } from "./justify.ts";
import { compOf } from "./workflow.ts";

type Check = (job: Job, dir: string, roundDir: string, to: string) => void;

const needStatus = (dir: string, file: string): void =>
  need(kv(join(dir, file))["STATUS"] === "READY", `${file} needs STATUS: READY`);

const CHECKS: Record<string, Check> = {
  scope: (_job, dir) => needStatus(dir, "scope.md"),
  review: (job, _dir, roundDir) => {
    const missing = job.reviewers.filter(
      (reviewer) =>
        !["PASS", "CHANGES"].includes(kv(join(roundDir, `review-${reviewer}.md`))["VERDICT"] ?? ""),
    );
    need(!missing.length, `missing reviews: ${missing.join(", ")}`);
  },
  reconcile: (_job, dir) => needStatus(dir, "reconcile.md"),
  verify: (_job, dir) => needStatus(dir, "verified.md"),
  prove: (_job, dir, _roundDir, to) => {
    const status = kv(join(dir, "uat.md"))["STATUS"] ?? "";
    need(["PASS", "FAIL"].includes(status), "uat.md needs STATUS: PASS or STATUS: FAIL");
    const isFailure = status === "FAIL";
    need(
      isFailure === (to === "failed"),
      `uat.md says STATUS: ${status}, so it cannot go to ${to}`,
    );
  },
  report: (_job, dir) => {
    const report = kv(join(dir, "report.md"));
    need(
      report["STATUS"] === "READY" && /^\d+$/.test(report["FINDINGS"] ?? ""),
      "report.md needs STATUS: READY and FINDINGS: <n>",
    );
  },
};

export function justifyReview(job: Job, cur: string, to: string): string {
  const dir = jobdir(job.id);
  const roundDir = join(dir, "round-1");
  if (cur in compOf(job).custom) {
    return fromCustom(job, cur, to);
  }
  if (to === "needs-human") {
    need(kv(join(dir, "blocked.md"))["STATUS"] === "BLOCKED", "blocked.md needs STATUS: BLOCKED");
  } else if (cur === "scope" && to === "rejected") {
    need(existsSync(join(dir, "rejection.md")), "rejection.md missing");
  } else if (isAudit(job)) {
    needAuditEvidence(job);
  } else {
    CHECKS[cur]?.(job, dir, roundDir, to);
  }
  return to;
}
