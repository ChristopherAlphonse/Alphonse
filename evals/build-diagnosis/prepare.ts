import { join } from "node:path";
import { makeWorktree } from "../../src/job/repo/repo.ts";
import { loadJob, saveJob } from "../../src/job/state.ts";
import { alphonse, sh, writeAll } from "../lib/run-eval.ts";
import { DIAGNOSIS_JOB_FILES, type DiagnosisCase } from "./cases.ts";

export const JOB_ID = "fx-build";

/** Commits the case's base, starts the job's build, then leaves round 1 uncommitted in its worktree. */
export function prepareDiagnosis(root: string, each: DiagnosisCase): void {
  writeAll(root, each.base);
  sh(root, ["git", "add", ...Object.keys(each.base)]);
  sh(root, ["git", "commit", "-q", "-m", "feat: read amounts and refunds"]);
  alphonse(root, "job", ["create", JOB_ID, "Invoice total", "--quick"]);
  sh(root, [process.execPath, import.meta.path]);
  writeAll(join(root, ".worktrees", JOB_ID), each.round1);
  writeAll(join(root, ".planning", "alphonse", "jobs", JOB_ID), DIAGNOSIS_JOB_FILES(each));
}

// Job state reads its project root once, at import, so the worktree is made in a process of its own.
if (import.meta.main) {
  const job = loadJob(JOB_ID);
  makeWorktree(job);
  saveJob({ ...job, round: 1 });
}
