import {
  type FindingOwner,
  AUDIT_CATEGORIES,
  LOCATION,
  citationProblem,
  locationOf,
  onceEach,
  proseLines,
} from "./audit-format.ts";
import type { Spot } from "./audit-spots.ts";

/** Follows every entry point end to end without the lanes' results: they search by category, it by path. */
export const TRACE_STAGE = "trace-flows";
/** Tries to break every category the lanes ruled on, above all the ones they passed. */
export const CHALLENGE_STAGE = "challenge";

/** The stages that look again after the lanes, in order, and what their findings may be. */
export const SECOND_LOOKS: Record<string, FindingOwner> = {
  [TRACE_STAGE]: { file: TRACE_STAGE, prefix: "TRACE", categories: AUDIT_CATEGORIES },
  [CHALLENGE_STAGE]: { file: CHALLENGE_STAGE, prefix: "CHAL", categories: AUDIT_CATEGORIES },
};

const TRACED_LINE = new RegExp(`^[-*]\\s+\\[traced\\]\\s+${LOCATION}\\s+\\S`);
const TRACED_START = /^\s*[-*]\s+\[traced\]/;
const CHALLENGE_LINE =
  /^[-*]\s+\[(?<outcome>held|broken)\]\s+(?<category>[a-z-]+):\s*(?<note>\S.*)$/;
const CHALLENGE_START = /^\s*[-*]\s+\[(held|broken)\]/;
const ANY_LOCATION = new RegExp(LOCATION);
const FINDING_ID = /\bCHAL-\d+\b/g;

/** The files the trace followed, from its `[traced]` lines. */
export const filesTraced = (path: string): string[] =>
  proseLines(path).flatMap((line) => TRACED_LINE.exec(line)?.groups?.["path"] ?? []);

/** Why a trace does not account for every entry point and every risky line the engine found. */
export function traceProblems(
  path: string,
  { entries, spots, tree }: { entries: string[]; spots: Spot[]; tree: string },
): string[] {
  const files = new Set<string>();
  const lines = new Set<string>();
  const problems: string[] = [];
  for (const line of proseLines(path)) {
    const groups = TRACED_LINE.exec(line)?.groups;
    if (groups) {
      const at = locationOf(groups);
      files.add(at.path);
      lines.add(`${at.path}:${at.line}`);
      const problem = citationProblem(tree, at);
      problems.push(...(problem ? [problem] : []));
    } else if (TRACED_START.test(line)) {
      problems.push(`not a traced line, use '- [traced] <path:line> <what you found>': ${line}`);
    }
  }
  return [
    ...problems,
    ...entries
      .filter((file) => !files.has(file))
      .map((file) => `${file} takes input and has no [traced] line`),
    ...spots
      .filter((spot) => !lines.has(`${spot.path}:${spot.line}`))
      .map((spot) => `${spot.path}:${spot.line} ${spot.why} and has no [traced] line`),
  ];
}

/** Why a challenge has not tried to break every category. A `held` cites the control that stopped the attack. */
export function challengeProblems(
  path: string,
  { findings, tree }: { findings: { id: string; category: string }[]; tree: string },
): string[] {
  const items: { outcome: string; category: string; note: string }[] = [];
  const problems: string[] = [];
  for (const line of proseLines(path)) {
    const groups = CHALLENGE_LINE.exec(line)?.groups;
    if (groups) {
      const { outcome = "", category = "", note = "" } = groups;
      items.push({ outcome, category, note });
    } else if (CHALLENGE_START.test(line)) {
      problems.push(
        `not a challenge line, use '- [held|broken] <category>: <attack and result>': ${line}`,
      );
    }
  }
  const broken = new Set(findings.map((finding) => finding.category));
  return [
    ...problems,
    ...onceEach(
      items.map((item) => item.category),
      AUDIT_CATEGORIES,
    ),
    ...items.flatMap(({ outcome, category, note }) => {
      if (outcome === "broken") {
        const ids = note.match(FINDING_ID) ?? [];
        const isNamed = ids.some((id) => findings.some((each) => each.id === id));
        return isNamed ? [] : [`${category} is broken, so name its CHAL finding`];
      }
      const at = ANY_LOCATION.exec(note)?.groups;
      const problem = at
        ? citationProblem(tree, locationOf(at))
        : `${category}: held needs the path:line that stopped the attack`;
      return [
        ...(problem ? [problem] : []),
        ...(broken.has(category) ? [`${category} has a CHAL finding, so it is broken`] : []),
      ];
    }),
  ];
}
