import { existsSync } from "node:fs";
import { txt } from "../../lib/value.ts";
import { auditLines } from "../state.ts";
import {
  LOCATION,
  type Parsed,
  citationProblem,
  locationOf,
  missingFields,
  onceEach,
  proseLines,
  sections,
} from "./audit-format.ts";

/** The stage that settles what the source alone could not, and the only one that may ask the user. */
export const INVESTIGATE_STAGE = "investigate";
export const QUESTIONS_FILE = "questions.md";

const QUESTION_LINE = /^###\s+(?<ids>[A-Z]+-L?\d+(?:,\s*[A-Z]+-L?\d+)*)\s+\S/;
const QUESTION_FIELDS = ["Where to look", "Unsafe if"];
const ANSWER = "Answer";

const ATTACK_LINE = new RegExp(
  `^[-*]\\s+(?<id>[A-Z]+-L?\\d+)\\s+(?<outcome>REPRODUCED|REFUTED|NOT-RUNNABLE)\\s+${LOCATION}\\s+(?<reason>\\S.*)$`,
);
const ATTACK_START = /^[-*]\s+[A-Z]+-L?\d+\b/;
const ANY_LOCATION = new RegExp(LOCATION);

export type Attack = { id: string; outcome: string };

const wasAsked = (jid: string): boolean =>
  auditLines().some(
    (entry) =>
      entry["job"] === jid &&
      entry["action"] === "unblock" &&
      txt(entry["detail"]).startsWith(`-> ${INVESTIGATE_STAGE};`),
  );

/**
 * Why the questions for the user are not finished. A blank answer holds the job until the user has
 * had the job in hand once; after that a blank means "unknown", and the stage rules on the unsafe case.
 */
export function questionProblems(path: string, jid: string, open: string[]): string[] {
  if (!existsSync(path)) {
    return [];
  }
  const mayStillAsk = !wasAsked(jid);
  return sections(path).flatMap(({ heading, fields }) => {
    const ids = QUESTION_LINE.exec(heading)?.groups?.["ids"];
    if (!ids) {
      return [`not a question heading, use '### <id> <question>': ${heading}`];
    }
    const isBlank = !fields.get(ANSWER);
    return [
      ...missingFields(ids, QUESTION_FIELDS, fields),
      ...ids
        .split(",")
        .map((id) => id.trim())
        .filter((id) => !open.includes(id))
        .map((id) => `${id} is not open, so it needs no question`),
      ...(isBlank && mayStillAsk
        ? [`${ids}: the user has not answered yet, so stop with blocked.md`]
        : []),
    ];
  });
}

/** Reads what happened when each confirmed finding was attacked. `folder` is the job folder, `tree` the audited code. */
export function readAttacks(
  path: string,
  wanted: string[],
  { folder, tree }: { folder: string; tree: string },
): Parsed<Attack> {
  const items: Attack[] = [];
  const problems: string[] = [];
  for (const line of proseLines(path)) {
    const groups = ATTACK_LINE.exec(line)?.groups;
    if (!groups) {
      if (ATTACK_START.test(line)) {
        problems.push(`not an attack line: ${line}`);
      }
      continue;
    }
    const { id = "", outcome = "", reason = "" } = groups;
    items.push({ id, outcome });
    const wasRun = outcome !== "NOT-RUNNABLE";
    const problem = citationProblem(wasRun ? folder : tree, locationOf(groups));
    if (problem) {
      problems.push(
        `${id}: ${wasRun ? "cite the test you ran in the job folder: " : ""}${problem}`,
      );
    }
    const control = ANY_LOCATION.exec(reason)?.groups;
    const stoppedBy = control && !citationProblem(tree, locationOf(control));
    if (outcome === "REFUTED" && !stoppedBy) {
      problems.push(`${id}: REFUTED needs the path:line of the control that stopped the attack`);
    }
  }
  problems.push(
    ...onceEach(
      items.map((item) => item.id),
      wanted,
    ),
  );
  return { items, problems };
}
