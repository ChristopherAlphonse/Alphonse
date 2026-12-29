import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { reviewFindings } from "../../src/job/logic/findings.ts";
import { kv } from "../../src/job/state.ts";
import { alphonse, sh, writeAll } from "../lib/run-eval.ts";
import type { DiffCase } from "./cases.ts";
import type { DiffOutput } from "./grade.ts";

export const JOB_ID = "fx-diff";
const jobDir = (root: string): string => join(root, ".planning", "alphonse", "jobs", JOB_ID);

const SCOPE = `STATUS: READY

# Scope

**TL;DR:** The branch adds a tenant's report list at /reports.

- Boundary map: src/db.ts opens SQLite. The reports table has id, title, created_at and tenant_id.
- src/server.ts resolves the session and passes its tenant to every route.
- Tooling: none configured.
`;

function commit(root: string, files: Record<string, string>, message: string): void {
  writeAll(root, files);
  sh(root, ["git", "add", ...Object.keys(files)]);
  sh(root, ["git", "commit", "-q", "-m", message]);
}

/** Commits the case's diff on a branch, then moves a real code review of it to the review stage. */
export function prepareDiff(root: string, each: DiffCase): void {
  commit(root, each.base, "feat: serve the api");
  sh(root, ["git", "switch", "-q", "-c", "work"]);
  commit(root, each.change, "feat: list reports");
  sh(root, ["git", "switch", "-q", "main"]);
  alphonse(root, "job", ["create", JOB_ID, "Review the report list", "--review", "main", "work"]);
  writeAll(jobDir(root), { "scope.md": SCOPE });
  alphonse(root, "job", ["advance", JOB_ID, "review"]);
}

function refusal(root: string): string {
  try {
    alphonse(root, "job", ["advance", JOB_ID, "reconcile"]);
    return "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** The security review, what the engine reads in it, and why the engine would not let the job move on. */
export function diffOutput(root: string): string | null {
  const path = join(jobDir(root), "round-1", "review-security.md");
  if (!existsSync(path)) {
    return null;
  }
  const output: DiffOutput = {
    file: readFileSync(path, "utf8"),
    verdict: kv(path)["VERDICT"] ?? "",
    blocking: reviewFindings(path)
      .filter((finding) => finding.blocks)
      .map((finding) => finding.file),
    refused: refusal(root),
  };
  return JSON.stringify(output);
}
