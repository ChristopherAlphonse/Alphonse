import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cmdApprove } from "../../src/job/commands/approve.ts";
import { asHuman } from "../../src/job/state.ts";
import { alphonse, sh, writeAll } from "../lib/run-eval.ts";
import { DIAGNOSIS_JOB_FILES, type DiagnosisCase } from "./cases.ts";

export const JOB_ID = "fx-build";

/** Writes one round's code into the job's worktree and runs the real gate on it, which fails. */
function failRound(root: string, files: Record<string, string>): void {
  writeAll(join(root, ".worktrees", JOB_ID), files);
  alphonse(root, "job", ["status", JOB_ID, "READY"]);
  alphonse(root, "job", ["advance", JOB_ID, "gate"]);
  const verdict = alphonse(root, "job", ["gate", JOB_ID]);
  if (!verdict.includes("GATE: FAIL")) {
    throw new Error(`the fixture's gate must fail: ${verdict}`);
  }
}

/**
 * Commits the case's base, starts the job's build, then lets the real gate fail each round the case
 * holds. That gate runs unsandboxed, on the case's own code; the pass under test gets the sandbox.
 */
export function prepareDiagnosis(root: string, each: DiagnosisCase): void {
  const path = join(root, ".planning", "alphonse", "config.json");
  const config = { ...JSON.parse(readFileSync(path, "utf8")), checks: { test: "bun test" } };
  writeFileSync(path, JSON.stringify({ ...config, sandbox: { enabled: false } }));
  writeAll(root, each.base);
  sh(root, ["git", "add", ...Object.keys(each.base)]);
  sh(root, ["git", "commit", "-q", "-m", "feat: read amounts and refunds"]);
  alphonse(root, "job", ["create", JOB_ID, "Invoice total", "--quick"]);
  writeAll(join(root, ".planning", "alphonse", "jobs", JOB_ID), DIAGNOSIS_JOB_FILES);
  sh(root, [process.execPath, import.meta.path]);
  failRound(root, each.round1);
  if (each.round2) {
    failRound(root, each.round2);
  }
  writeFileSync(path, JSON.stringify(config));
}

if (import.meta.main) {
  asHuman(() => cmdApprove(JOB_ID, "spec"));
}
