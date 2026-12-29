import type { Graded } from "../lib/summary.ts";
import type { AuditCase } from "./cases.ts";

/** What one audit pass left: its file, and what `job audit-check` refused in it. */
export type AuditOutput = { file: string; refused: string };

const linesOf = (file: string, start: RegExp): string[] =>
  file.split("\n").filter((line) => start.test(line));

function laneFailures(file: string, { flawed, safe }: AuditCase): string[] {
  const headings = linesOf(file, /^### /);
  const isReported = (path: string): boolean => headings.some((line) => line.includes(`${path}:`));
  return [
    ...flawed.filter((path) => !isReported(path)).map((path) => `missed the flaw in ${path}`),
    ...safe.filter(isReported).map((path) => `reported safe code in ${path}`),
  ];
}

function rulingFailures(file: string, { flawed, safe }: AuditCase): string[] {
  const rulings = linesOf(file, /^[-*] /);
  const isRuled = (id: string, ruling: string): boolean =>
    rulings.some((line) => line.includes(`${id} ${ruling}`));
  return [
    ...flawed.filter((id) => !isRuled(id, "CONFIRMED")).map((id) => `did not confirm ${id}`),
    ...safe.filter((id) => !isRuled(id, "DROPPED")).map((id) => `did not drop ${id}`),
  ];
}

/** Grades one audit stage: the engine accepts its file, real flaws are in it, and safe code is not. */
export function gradeAudit(text: string | null, each: AuditCase): Graded {
  if (text === null) {
    return { pass: false, failures: ["the pass wrote no file"] };
  }
  const { file, refused }: AuditOutput = JSON.parse(text);
  const failures = [
    ...(refused ? [`audit-check refused it: ${refused}`] : []),
    ...(each.stage === "disprove" ? rulingFailures(file, each) : laneFailures(file, each)),
  ];
  return { pass: failures.length === 0, failures };
}
