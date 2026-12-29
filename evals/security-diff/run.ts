import { runEval } from "../lib/run-eval.ts";
import { DIFF_CASES } from "./cases.ts";
import { gradeDiff } from "./grade.ts";
import { JOB_ID, diffOutput, prepareDiff } from "./prepare.ts";

runEval({
  name: "security-diff",
  jobId: JOB_ID,
  cases: DIFF_CASES,
  prepare: prepareDiff,
  artifact: diffOutput,
  artifactFile: "output.json",
  grade: gradeDiff,
});
