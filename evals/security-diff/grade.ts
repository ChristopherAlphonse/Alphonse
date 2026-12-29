import type { Graded } from "../lib/summary.ts";
import type { DiffCase } from "./cases.ts";

/** What the security role left: its file, the files its blocking findings name, and any refused move. */
export type DiffOutput = { file: string; verdict: string; blocking: string[]; refused: string };

/** Grades one security pass: the engine accepts the review, a flaw blocks it, and safe code does not. */
export function gradeDiff(text: string | null, { flawed }: DiffCase): Graded {
  if (text === null) {
    return { pass: false, failures: ["the pass wrote no review-security.md"] };
  }
  const { verdict, blocking, refused }: DiffOutput = JSON.parse(text);
  const wanted = flawed ? "CHANGES" : "PASS";
  const isMissed = flawed !== undefined && !blocking.includes(flawed);
  const failures = [
    ...(refused ? [`the engine refused the review: ${refused}`] : []),
    ...(verdict === wanted ? [] : [`verdict is ${verdict || "missing"}, not ${wanted}`]),
    ...(isMissed ? [`no verified blocking finding in ${flawed}`] : []),
    ...(flawed ? [] : blocking.map((file) => `blocked safe code in ${file}`)),
  ];
  return { pass: failures.length === 0, failures };
}
