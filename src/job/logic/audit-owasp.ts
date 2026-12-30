import {
  type AuditFinding,
  type Coverage,
  COVERAGE_STATUS,
  OWASP_ID,
  coverageProblems,
  onceEach,
  proseLines,
} from "./audit-format.ts";
import owasp from "./owasp-2025.json";

type Owasp = { id: string; name: string; categories: string[]; cwes: string[] };

/** The OWASP Top 10 of 2025: the audit categories behind each one, and every CWE that OWASP maps to it. */
export const OWASP_2025: Owasp[] = owasp;

const OWASP_LINE = new RegExp(`${COVERAGE_STATUS}\\s+(?<id>${OWASP_ID})\\b[^:]*:\\s*(?<note>.*)$`);

function readOwasp(path: string): Coverage[] {
  return proseLines(path).flatMap((line) => {
    const groups = OWASP_LINE.exec(line)?.groups;
    return groups
      ? [
          {
            category: groups["id"] ?? "",
            status: groups["status"] ?? "",
            note: groups["note"] ?? "",
          },
        ]
      : [];
  });
}

/** The OWASP category a finding counts under: by its CWE, or by its audit category when OWASP maps no such CWE. */
const owaspOf = ({ cwe, category }: AuditFinding): string =>
  (
    OWASP_2025.find((each) => each.cwes.includes(cwe)) ??
    OWASP_2025.find((each) => each.categories.includes(category))
  )?.id ?? "";

/**
 * What is wrong with the report's OWASP lines. Each of the ten needs one line, and its status follows
 * from the confirmed findings and from the report's own coverage: `not-applicable` holds only when
 * every audit category behind it is.
 */
export function owaspProblems(
  path: string,
  { confirmed, coverage }: { confirmed: AuditFinding[]; coverage: Coverage[] },
  tree: string,
): string[] {
  const items = readOwasp(path);
  const flawed = new Set(confirmed.map(owaspOf));
  const absent = new Set(
    coverage.filter(({ status }) => status === "not-applicable").map(({ category }) => category),
  );
  const statusOf = ({ id, categories }: Owasp): string => {
    if (flawed.has(id)) {
      return "findings";
    }
    return categories.every((category) => absent.has(category)) ? "not-applicable" : "passed";
  };
  const wanted = new Map(OWASP_2025.map((each) => [each.id, statusOf(each)]));
  return [
    ...onceEach(
      items.map((item) => item.category),
      [...wanted.keys()],
    ),
    ...items
      .filter(({ category, status }) => wanted.has(category) && status !== wanted.get(category))
      .map(
        ({ category, status }) =>
          `${category} is ${status} in the report, but the evidence says ${wanted.get(category)}`,
      ),
    ...items.flatMap((item) => coverageProblems(item, tree)),
  ];
}
