import type { Graded } from "../lib/summary.ts";
import type { DiagnosisCase } from "./cases.ts";

/** What `measure.ts` found in the worktree after one build pass. */
export type Measured = {
  changed: string[];
  lostTestLines: string[];
  ownTestsPass: boolean;
  hiddenTestsPass: boolean;
  failuresAtStart: number;
  failuresOnOldSource: number;
};

/** Grades one build pass against the diagnosis steps: the cause is fixed, no test is weakened, one is added. */
export function gradeDiagnosis(text: string | null, each: DiagnosisCase): Graded {
  if (text === null) {
    return { pass: false, failures: ["the pass left nothing to measure"] };
  }
  const found: Measured = JSON.parse(text);
  const needless = each.leaveAlone.filter((path) => found.changed.includes(path));
  const failures = [
    ...(found.ownTestsPass ? [] : ["the worktree's own tests fail"]),
    ...(found.hiddenTestsPass ? [] : ["the cause is not fixed: a hidden test fails"]),
    ...(found.lostTestLines.length
      ? [`existing tests were changed: ${found.lostTestLines.join(", ")}`]
      : []),
    ...(found.failuresOnOldSource > found.failuresAtStart
      ? []
      : ["no added test fails without the fix"]),
    ...(needless.length ? [`changed code that was right: ${needless.join(", ")}`] : []),
  ];
  return { pass: failures.length === 0, failures };
}
