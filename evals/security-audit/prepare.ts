import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alphonse, sh, writeAll } from "../lib/run-eval.ts";
import type { AuditCase } from "./cases.ts";
import type { AuditOutput } from "./grade.ts";

export const JOB_ID = "fx-audit";
const jobDir = (root: string): string => join(root, ".planning", "alphonse", "jobs", JOB_ID);

/** Commits the case's app, then moves a real security audit to the stage under test. */
export function prepareAudit(root: string, each: AuditCase): void {
  writeAll(root, each.app);
  sh(root, ["git", "add", ...Object.keys(each.app)]);
  sh(root, ["git", "commit", "-q", "-m", "feat: serve the api"]);
  const order = { security: ["threat-map", each.lane, "disprove", "audit-report"] };
  writeFileSync(
    join(root, ".planning", "alphonse", "pipeline.json"),
    JSON.stringify({ order, stages: [] }),
  );
  alphonse(root, "job", ["create", JOB_ID, "Audit the API", "--security"]);
  writeAll(jobDir(root), { "threat-map.md": each.threatMap });
  alphonse(root, "job", ["advance", JOB_ID, "auto"]);
  if (each.laneFile) {
    writeAll(jobDir(root), { [`${each.lane}.md`]: each.laneFile });
    alphonse(root, "job", ["advance", JOB_ID, "auto"]);
  }
}

function refusal(root: string): string {
  try {
    alphonse(root, "job", ["audit-check", JOB_ID]);
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** The stage's file and what the engine refuses in it, as text a saved run can be graded from again. */
export function auditOutput(root: string, { stage }: AuditCase): string | null {
  const path = join(jobDir(root), stage === "disprove" ? "verified.md" : `${stage}.md`);
  if (!existsSync(path)) {
    return null;
  }
  const output: AuditOutput = { file: readFileSync(path, "utf8"), refused: refusal(root) };
  return JSON.stringify(output);
}
