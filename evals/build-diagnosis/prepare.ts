import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cmdApprove } from "../../src/job/commands/approve.ts";
import { refusalIn, saveRefusal } from "../../src/job/logic/refusal.ts";
import { asHuman } from "../../src/job/state.ts";
import { jobCommand } from "../../src/tick/run/jobs.ts";
import { alphonse, sh, writeAll } from "../lib/run-eval.ts";
import { DIAGNOSIS_JOB_FILES, type DiagnosisCase } from "./cases.ts";

export const JOB_ID = "fx-build";
const HOLD = "hold";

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

/** Writes round 1 as a build that never reported, then keeps the engine's real refusal as the loop does. */
function holdBuild(root: string, files: Record<string, string>): void {
  writeAll(join(root, ".worktrees", JOB_ID), files);
  sh(root, [process.execPath, import.meta.path, HOLD]);
}

/**
 * Commits the case's base and starts the job's build. A held case stops there, refused by the
 * engine. For any other case the real gate then fails each round the case holds. That gate runs
 * unsandboxed, on the case's own code; the pass under test gets the sandbox.
 */
export function prepareDiagnosis(root: string, each: DiagnosisCase): void {
  const path = join(root, ".planning", "alphonse", "config.json");
  const config = { ...JSON.parse(readFileSync(path, "utf8")), checks: { test: "bun test" } };
  writeFileSync(path, JSON.stringify({ ...config, sandbox: { enabled: false } }));
  writeAll(root, each.base);
  sh(root, ["git", "add", ...Object.keys(each.base)]);
  sh(root, ["git", "commit", "-q", "-m", "feat: read amounts and refunds"]);
  alphonse(root, "job", ["create", JOB_ID, "Invoice total", "--quick"]);
  writeAll(join(root, ".planning", "alphonse", "jobs", JOB_ID), {
    ...DIAGNOSIS_JOB_FILES,
    ...each.jobFiles,
  });
  sh(root, [process.execPath, import.meta.path]);
  if (each.held) {
    holdBuild(root, each.round1);
  } else {
    failRound(root, each.round1);
  }
  if (each.round2) {
    failRound(root, each.round2);
  }
  writeFileSync(path, JSON.stringify(config));
}

if (import.meta.main) {
  const [, , mode] = process.argv;
  if (mode === HOLD) {
    saveRefusal(JOB_ID, refusalIn(jobCommand("advance", JOB_ID, "auto").err));
  } else {
    asHuman(() => cmdApprove(JOB_ID, "spec"));
  }
}
