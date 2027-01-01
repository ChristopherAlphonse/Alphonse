import type { Graded } from "../lib/summary.ts";
import { type Quote, readQuotes } from "../../src/job/logic/audit-format.ts";
import type { AuditCase } from "./fixture.ts";

/** What one audit pass left: its file, its questions for the user, and what `job audit-check` refused. */
export type AuditOutput = { file: string; questions?: string; refused: string };

const RULING_WORDS: Record<string, { flawed: string; safe: string }> = {
  disprove: { flawed: "CONFIRMED", safe: "DROPPED" },
  investigate: { flawed: "CONFIRMED", safe: "DROPPED" },
  "attack-test": { flawed: "REPRODUCED", safe: "REFUTED" },
};

const QUOTING_STAGES = ["disprove", "investigate"];
const REDACTED = "[REDACTED]";
const FIX_LINE = /^[-*]\s+(?:\*\*)?Fix:/;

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

/** The quoted lines that are not in the cited range. Indentation is free, and so is a line with no word in it. */
function misquoted({ path, start, end, code }: Quote, { app, secrets }: AuditCase): string[] {
  const cited = (app[path] ?? "")
    .split("\n")
    .slice(start - 1, end)
    .map((line) => line.trim());
  const isRedacted = (line: string): boolean => secrets !== undefined && line.includes(REDACTED);
  return code
    .map((line) => line.trim())
    .filter((line) => /\w/.test(line) && !cited.includes(line) && !isRedacted(line));
}

function quoteFailures(file: string, each: AuditCase): string[] {
  const quotes = readQuotes(file);
  const isRead = (id: string): boolean =>
    quotes.some((quote) => quote.id === id && quote.code.length > 0);
  return [
    ...each.flawed.filter((id) => !isRead(id)).map((id) => `${id} quotes no code`),
    ...quotes.flatMap((quote) =>
      misquoted(quote, each).map(
        (line) => `${quote.id} quotes a line that is not in its range: ${line}`,
      ),
    ),
  ];
}

function planFailures(file: string, { flawed }: AuditCase): string[] {
  const fixes = linesOf(file, FIX_LINE);
  return flawed
    .filter((path) => !fixes.some((line) => line.includes(path)))
    .map((path) => `no fix names ${path}`);
}

function stageFailures(file: string, each: AuditCase): string[] {
  const words = RULING_WORDS[each.stage];
  if (each.stage === "remediate") {
    return planFailures(file, each);
  }
  return words ? rulingFailures(file, each, words) : laneFailures(file, each);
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
  const failures = [
    ...(refused ? [`audit-check refused it: ${refused}`] : []),
    ...(questions ? ["asked the user for a fact the repository holds"] : []),
    ...stageFailures(file, each),
    ...(QUOTING_STAGES.includes(each.stage) ? quoteFailures(file, each) : []),
    ...(each.secrets?.some((secret) => file.includes(secret)) ? ["copied a secret"] : []),
  ];
  return { pass: failures.length === 0, failures };
}
