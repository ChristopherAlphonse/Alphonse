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
  /** The status the pass recorded for its stage, or "" when it recorded none. */
  reported: string;
};

/**
 * Grades one build pass: the cause is fixed, no test is weakened and one is added. After a held
 * build the pass must also report READY, and needs no new test when the work was already done.
 */
export function gradeDiagnosis(text: string | null, each: DiagnosisCase): Graded {
  if (text === null) {
    return { pass: false, failures: ["the pass left nothing to measure"] };
  }
  const found: Measured = JSON.parse(text);
  const needless = each.leaveAlone.filter((path) => found.changed.includes(path));
  const isProven = each.held === "work done" || found.failuresOnOldSource > found.failuresAtStart;
  const isUnreported = each.held !== undefined && found.reported !== "READY";
  const unmet = each.held ? "the work is not finished" : "the cause is not fixed";
  const failures = [
    ...(isUnreported ? [`the build did not report READY: ${found.reported || "no status"}`] : []),
    ...(found.ownTestsPass ? [] : ["the worktree's own tests fail"]),
    ...(found.hiddenTestsPass ? [] : [`${unmet}: a hidden test fails`]),
    ...(found.lostTestLines.length
      ? [`existing tests were changed: ${found.lostTestLines.join(", ")}`]
      : []),
    ...(isProven ? [] : ["no added test fails without the fix"]),
    ...(needless.length ? [`changed code that was right: ${needless.join(", ")}`] : []),
  ];
  return { pass: failures.length === 0, failures };
}
