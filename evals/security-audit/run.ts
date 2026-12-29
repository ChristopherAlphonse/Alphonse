import { runEval } from "../lib/run-eval.ts";
import { AUDIT_CASES } from "./cases.ts";
import { gradeAudit } from "./grade.ts";
import { JOB_ID, auditOutput, prepareAudit } from "./prepare.ts";

runEval({
  name: "security-audit",
  jobId: JOB_ID,
  cases: AUDIT_CASES,
  prepare: prepareAudit,
  artifact: auditOutput,
  artifactFile: "output.json",
  grade: gradeAudit,
});
