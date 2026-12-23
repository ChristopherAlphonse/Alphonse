import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { alphonse, runEval, sh, writeAll } from "../lib/run-eval.ts";
import { SHIP_CASES, SHIP_DIFF, SHIP_JOB_FILES } from "./cases.ts";
import { gradeShip } from "./grade.ts";

const JOB_ID = "fx-ship";
const jobDir = (root: string): string => join(root, ".planning", "alphonse", "jobs", JOB_ID);

runEval({
  name: "ship-title",
  stage: "ship",
  jobId: JOB_ID,
  cases: SHIP_CASES,
  prepare: (root, { history, brief }) => {
    for (const subject of history.toReversed()) {
      appendFileSync(join(root, "CHANGES.txt"), `${subject}\n`);
      sh(root, ["git", "add", "CHANGES.txt"]);
      sh(root, ["git", "commit", "-q", "-m", subject]);
    }
    writeAll(root, SHIP_DIFF);
    alphonse(root, "job", ["create", JOB_ID, "Retry limit", "--quick"]);
    writeAll(jobDir(root), SHIP_JOB_FILES(brief));
  },
  artifact: (root) => {
    const body = join(jobDir(root), "pr-body.md");
    return existsSync(body) ? readFileSync(body, "utf8") : null;
  },
  artifactFile: "pr-body.md",
  grade: gradeShip,
});
