import {
  AUDIT_CATEGORIES,
  LOCATION,
  type Location,
  type Parsed,
  citationProblem,
  locationOf,
  onceEach,
  proseLines,
  repeated,
} from "./audit-format.ts";

const LEAD_LINE = /^[-*]\s+\[lead\]\s+(?<id>[A-Z]+-L\d+)\s+(?<category>[a-z-]+)\s+(?<text>\S.*)$/;
const LEAD_START = /^\s*[-*]\s+\[lead\]/;
const HEADING = /^#{1,6}\s/;
const OPEN_HEADING =
  /^#{1,6}\s+(?:\d+[.)]?\s+)?(?:notes?|leads?|unknowns?|open (?:questions?|items?)|facts needed|not (?:reviewed|checked|covered)|(?:still )?to check|still open|unresolved|potential (?:risks?|findings?|issues?))\b/i;
const CONTINUATION = /^\s+\S/;
const LEAD_FORM = "- [lead] <PREFIX>-L<n> <category> <what to settle, with its path:line>";

const CLOSING_LINE = new RegExp(
  `^[-*]\\s+(?<lead>[A-Z]+-L\\d+)\\s+(?:FINDING\\s+(?<finding>[A-Z]+-\\d+)\\b.*|CLOSED\\s+${LOCATION}\\s+(?<reason>\\S.*))$`,
);
const CLOSING_START = /^[-*]\s+[A-Z]+-L\d+\b/;

/** Something an agent noticed and could not settle in its own stage. A later stage has to. */
export type Lead = { id: string; category: string };

/**
 * Reads the leads of one file. Text under a heading such as `## Notes` or `## Unknown` that is not a
 * lead is refused, because no later stage would settle it.
 */
export function readLeads(path: string, prefix: string): Parsed<Lead> {
  const items: Lead[] = [];
  const problems: string[] = [];
  let isOpenSection = false;
  for (const line of proseLines(path)) {
    if (HEADING.test(line)) {
      isOpenSection = OPEN_HEADING.test(line);
      continue;
    }
    const groups = LEAD_LINE.exec(line)?.groups;
    if (groups) {
      const { id = "", category = "" } = groups;
      items.push({ id, category });
      problems.push(
        ...(id.startsWith(`${prefix}-L`)
          ? []
          : [`${id}: leads in this file start with ${prefix}-L`]),
        ...(AUDIT_CATEGORIES.includes(category) ? [] : [`${id}: ${category} is not a category`]),
      );
      continue;
    }
    const isLoose = isOpenSection && line.trim() !== "" && !CONTINUATION.test(line);
    if (isLoose || LEAD_START.test(line)) {
      problems.push(`nobody would settle this, write it as '${LEAD_FORM}': ${line.trim()}`);
    }
  }
  problems.push(...repeated(items.map((lead) => lead.id)).map((id) => `${id} is used twice`));
  return { items, problems };
}

/** Why a file that must settle everything still leaves something open. */
export const openItemProblems = (path: string, file: string): string[] =>
  proseLines(path)
    .filter((line) => OPEN_HEADING.test(line) || LEAD_START.test(line))
    .map((line) => `${file} may leave nothing open, settle it or remove it: ${line.trim()}`);

type Closing = { lead: string; finding: string; at: Location | null };

/** Reads how each lead ended. Every lead becomes a finding in `findings`, or is closed at a real line. */
export function closingProblems(
  path: string,
  leads: Lead[],
  findings: string[],
  tree: string,
): string[] {
  const closings: Closing[] = [];
  const problems: string[] = [];
  for (const line of proseLines(path)) {
    const groups = CLOSING_LINE.exec(line)?.groups;
    if (groups) {
      const { lead = "", finding = "" } = groups;
      closings.push({ lead, finding, at: finding ? null : locationOf(groups) });
    } else if (CLOSING_START.test(line)) {
      problems.push(`not a closing line: ${line}`);
    }
  }
  return [
    ...problems,
    ...onceEach(
      closings.map((closing) => closing.lead),
      leads.map((lead) => lead.id),
    ),
    ...closings
      .filter(({ finding }) => finding && !findings.includes(finding))
      .map(({ lead, finding }) => `${lead}: ${finding} is not a finding of this audit`),
    ...closings
      .map(({ at }) => at && citationProblem(tree, at))
      .filter((problem) => problem !== null),
  ];
}
