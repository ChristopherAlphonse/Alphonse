import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AUDIT_LANES } from "../../src/job/logic/audit-format.ts";
import { QUESTIONS_FILE } from "../../src/job/logic/audit-settle.ts";
import { BASE_ORDER } from "../../src/job/pipeline/pipeline.ts";
import { alphonse, sh, writeAll } from "../lib/run-eval.ts";
import type { AuditCase } from "./fixture.ts";
import type { AuditOutput } from "./grade.ts";

export const JOB_ID = "fx-audit";
const jobDir = (root: string): string => join(root, ".planning", "alphonse", "jobs", JOB_ID);

/** A lane file that finds nothing, so an audit can pass the lanes a case does not test. */
const quietLane = (lane: string): string =>
  [
    "STATUS: DONE",
    "",
    ...(AUDIT_LANES[lane]?.categories ?? []).map(
      (name) => `- [passed] ${name}: package.json:1 read`,
    ),
    "",
  ].join("\n");

const READY_FILES = new Set(["verified.md", "investigated.md", "remediation.md"]);
const quietFile = (stage: string, file: string): string =>
  stage in AUDIT_LANES ? quietLane(stage) : `STATUS: ${READY_FILES.has(file) ? "READY" : "DONE"}\n`;

const OUTPUT: Record<string, string> = {
  disprove: "verified.md",
  investigate: "investigated.md",
  "attack-test": "attacks.md",
  remediate: "remediation.md",
  "audit-report": "report.md",
};
const outputOf = (stage: string): string => OUTPUT[stage] ?? `${stage}.md`;

/** Commits the case's app, then moves a real security audit to the stage under test. */
export function prepareAudit(root: string, each: AuditCase): void {
  writeAll(root, each.app);
  sh(root, ["git", "add", ...Object.keys(each.app)]);
  sh(root, ["git", "commit", "-q", "-m", "feat: serve the api"]);
  alphonse(root, "job", ["create", JOB_ID, "Audit the API", "--security"]);
  const stages = BASE_ORDER["security"] ?? [];
  for (const stage of stages.slice(0, stages.indexOf(each.stage))) {
    const file = outputOf(stage);
    writeAll(jobDir(root), { [file]: each.files[file] ?? quietFile(stage, file) });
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

const readOr = (path: string, missing: string): string =>
  existsSync(path) ? readFileSync(path, "utf8") : missing;

/** The stage's file, its questions, and what the engine refuses, as text a saved run can be graded from again. */
export function auditOutput(root: string, { stage }: AuditCase): string | null {
  const questions = readOr(join(jobDir(root), QUESTIONS_FILE), "");
  const file = readOr(join(jobDir(root), outputOf(stage)), "");
  if (!file && !questions) {
    return null;
  }
  const output: AuditOutput = { file, questions, refused: refusal(root) };
  return JSON.stringify(output);
}
