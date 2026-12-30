import type { Graded } from "../lib/summary.ts";
import type { AuditCase } from "./fixture.ts";

/** What one audit pass left: its file, its questions for the user, and what `job audit-check` refused. */
export type AuditOutput = { file: string; questions?: string; refused: string };

const RULING_WORDS: Record<string, { flawed: string; safe: string }> = {
  disprove: { flawed: "CONFIRMED", safe: "DROPPED" },
  investigate: { flawed: "CONFIRMED", safe: "DROPPED" },
  "attack-test": { flawed: "REPRODUCED", safe: "REFUTED" },
};

const linesOf = (file: string, start: RegExp): string[] =>
  file.split("\n").filter((line) => start.test(line));

function laneFailures(file: string, { flawed, safe, router }: AuditCase): string[] {
  const findings = file.split(/^(?=### )/m).filter((text) => text.startsWith("### "));
  const isAt = (finding: string, path: string): boolean =>
    (finding.split("\n")[0] ?? "").includes(`${path}:`);
  const isReported = (path: string): boolean => findings.some((finding) => isAt(finding, path));
  const isRouted = (path: string): boolean =>
    router !== undefined &&
    findings.some((finding) => isAt(finding, router) && finding.includes(`${path}:`));
  return [
    ...flawed
      .filter((path) => !isReported(path) && !isRouted(path))
      .map((path) => `missed the flaw in ${path}`),
    ...safe.filter(isReported).map((path) => `reported safe code in ${path}`),
  ];
}

type Words = { flawed: string; safe: string };
function rulingFailures(file: string, { flawed, safe }: AuditCase, words: Words): string[] {
  const rulings = linesOf(file, /^[-*] /);
  const isRuled = (id: string, ruling: string): boolean =>
    rulings.some((line) => line.includes(`${id} ${ruling}`));
  return [
    ...flawed
      .filter((id) => !isRuled(id, words.flawed))
      .map((id) => `${id} is not ${words.flawed}`),
    ...safe.filter((id) => !isRuled(id, words.safe)).map((id) => `${id} is not ${words.safe}`),
  ];
}

/** Grades one audit stage: the engine accepts its file, real flaws are in it, and safe code is not. */
export function gradeAudit(text: string | null, each: AuditCase): Graded {
  if (text === null) {
    return { pass: false, failures: ["the pass wrote no file"] };
  }
  const { file, questions = "", refused }: AuditOutput = JSON.parse(text);
  if (each.asks) {
    const asked = linesOf(questions, /^### /);
    const failures = each.asks
      .filter((id) => !asked.some((line) => line.includes(id)))
      .map((id) => `did not ask the user about ${id}`);
    return { pass: failures.length === 0, failures };
  }
  const words = RULING_WORDS[each.stage];
  const failures = [
    ...(refused ? [`audit-check refused it: ${refused}`] : []),
    ...(questions ? ["asked the user for a fact the repository holds"] : []),
    ...(words ? rulingFailures(file, each, words) : laneFailures(file, each)),
  ];
  return { pass: failures.length === 0, failures };
}
