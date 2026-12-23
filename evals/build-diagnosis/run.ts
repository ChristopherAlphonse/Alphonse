import { join } from "node:path";
import { runEval, sh } from "../lib/run-eval.ts";
import { DIAGNOSIS_CASES } from "./cases.ts";
import { gradeDiagnosis } from "./grade.ts";
import { JOB_ID, prepareDiagnosis } from "./prepare.ts";

runEval({
  name: "build-diagnosis",
  stage: "build",
  jobId: JOB_ID,
  cases: DIAGNOSIS_CASES,
  prepare: prepareDiagnosis,
  artifact: (root, { id }) =>
    sh(root, [process.execPath, join(import.meta.dir, "measure.ts"), JOB_ID, id]).trim(),
  artifactFile: "measured.json",
  grade: gradeDiagnosis,
});
