import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";

/** The security categories each audit lane must rule on. A category belongs to exactly one lane. */
export const AUDIT_LANES: Record<string, { prefix: string; categories: string[] }> = {
  "audit-access": {
    prefix: "ACCESS",
    categories: ["access-control", "authentication", "data-exposure"],
  },
  "audit-payments": { prefix: "PAY", categories: ["payments", "race-conditions"] },
  "audit-input": {
    prefix: "INPUT",
    categories: ["input-trust", "injection", "xss", "csrf", "cors"],
  },
  "audit-infra": {
    prefix: "INFRA",
    categories: ["rate-limits", "supply-chain", "private-caching", "denial-of-service"],
  },
  "audit-ai-files": { prefix: "AIFILE", categories: ["prompt-injection", "file-uploads"] },
  "audit-logic": { prefix: "LOGIC", categories: ["business-rules", "calculations"] },
  "audit-hardening": {
    prefix: "HARDEN",
    categories: [
      "cryptography",
      "misconfiguration",
      "integrity",
      "error-handling",
      "logging-alerting",
    ],
  },
};
export const AUDIT_CATEGORIES = Object.values(AUDIT_LANES).flatMap((lane) => lane.categories);

export const SEVERITIES = ["critical", "high", "medium", "low"];
const COVERAGE = ["passed", "findings", "needs-investigation", "not-applicable"];
export const FINDING_FIELDS = [
  "Entry point",
  "Trust boundary",
  "Data flow",
  "Attacker",
  "Impact",
  "Evidence",
  "CWE",
  "Fix",
  "Regression test",
];
const MAX_QUOTE_LINES = 10;
const PLAN_FIELDS = ["Fix", "Regression test", "Job"];

const SEVERITY = `\\[(?<severity>${SEVERITIES.join("|")})\\]`;
export const LOCATION = "`?(?<path>[^\\s`:]+):(?<line>\\d+)`?";
export const COVERAGE_STATUS = `^[-*]\\s+\\[(?<status>${COVERAGE.join("|")})\\]`;
const COVERAGE_LINE = new RegExp(`${COVERAGE_STATUS}\\s+(?<category>[a-z-]+):\\s*(?<note>.*)$`);
const FINDING_LINE = new RegExp(
  `^###\\s+(?<id>[A-Z]+-L?\\d+)\\s+${SEVERITY}\\s+(?<category>[a-z-]+)\\s+${LOCATION}\\s+(?<title>\\S.*)$`,
);
const RULING_LINE = new RegExp(
  `^[-*]\\s+(?<id>[A-Z]+-L?\\d+)\\s+(?<ruling>CONFIRMED|DROPPED|UNVERIFIABLE)\\s+${SEVERITY}\\s+${LOCATION}\\s+(?<reason>\\S.*)$`,
);
const PLAN_LINE = /^###\s+(?<ids>[A-Z]+-L?\d+(?:,\s*[A-Z]+-L?\d+)*)\s+\S/;
const FIELD_LINE = /^[-*]\s+(?:\*\*)?(?<name>[A-Z][A-Za-z ]+?):(?:\*\*)?\s*(?<value>.*)$/;
const ANY_LOCATION = new RegExp(LOCATION, "g");
const RULING_START = /^[-*]\s+[A-Z]+-L?\d+\b/;
export const OWASP_ID = "A\\d{2}:2025";
const COVERAGE_START = new RegExp(`${COVERAGE_STATUS}(?!\\s+${OWASP_ID}\\b)`);
const HEADING = "### ";
const FENCE = /^\s*(?<marker>```|~~~)/;
const QUOTE_START =
  /^\s*(?:`+|~+)\s*(?:\S+\s+)?(?<path>[^\s`:]+):(?<start>\d+)(?:-(?<end>\d+))?\s*$/;
const CWE_ID = /^CWE-\d+\b/;
const PROVEN = /^`?(VERIFIED \((read|ran)\)|\[ASSUMPTION\])/;

export type Location = { path: string; line: number };
export type Coverage = { category: string; status: string; note: string };
export type AuditFinding = Location & {
  id: string;
  severity: string;
  category: string;
  cwe: string;
};
export type Ruling = Location & { id: string; ruling: string; severity: string };
export type Parsed<Item> = { items: Item[]; problems: string[] };

const textOf = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");

type MarkedLine = { text: string; kind: "prose" | "open" | "code" | "close" };

/* Only the marker that opened a fence closes it, so quoted code may hold the other one. */
function markLines(text: string): MarkedLine[] {
  let opened = "";
  return text.split(/\r?\n/).map((line): MarkedLine => {
    const marker = FENCE.exec(line)?.groups?.["marker"] ?? "";
    if (!opened) {
      opened = marker;
      return { text: line, kind: marker ? "open" : "prose" };
    }
    if (marker !== opened) {
      return { text: line, kind: "code" };
    }
    opened = "";
    return { text: line, kind: "close" };
  });
}

/** The file's lines without fenced code, so quoted source is never read as a finding. */
export const proseLines = (path: string): string[] =>
  markLines(textOf(path))
    .filter((line) => line.kind === "prose")
    .map((line) => line.text);

export const locationOf = (groups: Record<string, string>): Location => ({
  path: groups["path"] ?? "",
  line: Number(groups["line"]),
});

export const repeated = (names: string[]): string[] => [
  ...new Set(names.filter((name, index) => names.indexOf(name) !== index)),
];

/** Why a cited `path:line` is not real code in the audited tree, or null when it is. */
export function citationProblem(tree: string, { path, line }: Location): string | null {
  const cited = `${path}:${line}`;
  try {
    const root = realpathSync(tree);
    const file = realpathSync(join(root, path));
    if (!file.startsWith(root + sep) || !statSync(file).isFile()) {
      return `${cited} is not a file in the audited commit`;
    }
    const total = readFileSync(file, "utf8").split("\n").length;
    return line >= 1 && line <= total ? null : `${cited} is past the end of the file`;
  } catch {
    return `${cited} is not a file in the audited commit`;
  }
}

/** Why one coverage line proves nothing: it has no note, or `passed` cites no real line. */
export function coverageProblems({ category, status, note }: Coverage, tree: string): string[] {
  if (!note.trim()) {
    return [`${category}: say what was read or why not`];
  }
  if (status !== "passed") {
    return [];
  }
  const cited = [...note.matchAll(ANY_LOCATION)].map((match) => locationOf(match.groups ?? {}));
  return cited.length
    ? cited.map((at) => citationProblem(tree, at)).filter((problem) => problem !== null)
    : [`${category}: passed needs the path:line of the control you read`];
}

/** Reads the coverage lines. Every category in `wanted` must appear once, and nothing else may. */
export function readCoverage(path: string, wanted: string[], tree: string): Parsed<Coverage> {
  const problems: string[] = [];
  const items: Coverage[] = [];
  for (const line of proseLines(path)) {
    const groups = COVERAGE_LINE.exec(line)?.groups;
    if (groups) {
      const { category = "", status = "", note = "" } = groups;
      items.push({ category, status, note });
    } else if (COVERAGE_START.test(line)) {
      problems.push(`not a coverage line: ${line}`);
    }
  }
  const names = items.map((item) => item.category);
  problems.push(
    ...wanted
      .filter((name) => !names.includes(name))
      .map((name) => `no line like '- [${COVERAGE.join("|")}] ${name}: note'`),
    ...names
      .filter((name) => !wanted.includes(name))
      .map((name) => `${name} is not yours to rule on`),
    ...repeated(names).map((name) => `${name} is covered twice`),
    ...items.flatMap((item) => coverageProblems(item, tree)),
  );
  return { items, problems };
}

export type Section = { heading: string; fields: Map<string, string> };

export function sections(path: string): Section[] {
  const out: Section[] = [];
  for (const line of proseLines(path)) {
    if (line.startsWith(HEADING)) {
      out.push({ heading: line, fields: new Map() });
      continue;
    }
    const field = FIELD_LINE.exec(line)?.groups;
    if (field) {
      out.at(-1)?.fields.set(field["name"] ?? "", (field["value"] ?? "").trim());
    }
  }
  return out;
}

export const missingFields = (
  id: string,
  wanted: string[],
  fields: Map<string, string>,
): string[] =>
  wanted.filter((name) => !fields.get(name)).map((name) => `${id}: '${name}:' is missing or empty`);

/** The ids and categories the findings of one file may use. */
export type FindingOwner = { file: string; prefix: string; categories: string[] };

/** Reads one file's findings. A heading that does not parse is a problem, never a skipped finding. */
export function readFindings(
  path: string,
  { file, prefix, categories }: FindingOwner,
  tree: string,
): Parsed<AuditFinding> {
  const items: AuditFinding[] = [];
  const problems: string[] = [];
  for (const { heading, fields } of sections(path)) {
    const groups = FINDING_LINE.exec(heading)?.groups;
    if (!groups) {
      problems.push(`not a finding heading: ${heading}`);
      continue;
    }
    const { id = "", severity = "", category = "" } = groups;
    const at = locationOf(groups);
    const cwe = CWE_ID.exec(fields.get("CWE") ?? "")?.[0] ?? "";
    items.push({ id, severity, category, cwe, ...at });
    const citation = citationProblem(tree, at);
    problems.push(
      ...(id.startsWith(`${prefix}-`) ? [] : [`${id}: ids in this file start with ${prefix}-`]),
      ...(categories.includes(category) ? [] : [`${id}: ${category} is not a ${file} category`]),
      ...(citation ? [`${id}: ${citation}`] : []),
      ...missingFields(id, FINDING_FIELDS, fields),
      ...(PROVEN.test(fields.get("Evidence") ?? "")
        ? []
        : [`${id}: Evidence starts with VERIFIED (read), VERIFIED (ran) or [ASSUMPTION]`]),
      ...(cwe ? [] : [`${id}: CWE starts with the closest id, such as CWE-639`]),
    );
  }
  problems.push(...repeated(items.map((item) => item.id)).map((id) => `${id} is used twice`));
  return { items, problems };
}

/** Why `ids` does not rule on every id in `wanted` exactly once, and on nothing else. */
export const onceEach = (ids: string[], wanted: string[]): string[] => [
  ...wanted.filter((id) => !ids.includes(id)).map((id) => `no ruling for ${id}`),
  ...ids
    .filter((id) => !wanted.includes(id))
    .map((id) => `${id} is not something this file has to rule on`),
  ...repeated(ids).map((id) => `${id} is ruled on twice`),
];

/** Reads the independent rulings. Every id in `wanted` needs exactly one. */
export function readRulings(path: string, wanted: string[], tree: string): Parsed<Ruling> {
  const items: Ruling[] = [];
  const problems: string[] = [];
  for (const line of proseLines(path)) {
    const groups = RULING_LINE.exec(line)?.groups;
    if (groups) {
      const { id = "", ruling = "", severity = "" } = groups;
      items.push({ id, ruling, severity, ...locationOf(groups) });
    } else if (RULING_START.test(line)) {
      problems.push(`not a ruling line: ${line}`);
    }
  }
  problems.push(
    ...onceEach(
      items.map((item) => item.id),
      wanted,
    ),
    ...items
      .filter((item) => item.ruling === "CONFIRMED")
      .map((item) => citationProblem(tree, item))
      .filter((problem) => problem !== null),
  );
  return { items, problems };
}

/** The code a ruling quotes as its proof. `id` is the ruling it stands under. */
export type Quote = {
  id: string;
  path: string;
  start: number;
  end: number;
  code: string[];
  isClosed: boolean;
};

/** Reads the fences that open with `path:start-end` under a ruling line. Other fences are not quotes. */
export function readQuotes(text: string): Quote[] {
  const quotes: Quote[] = [];
  let id = "";
  let current: Quote | undefined;
  for (const { text: line, kind } of markLines(text)) {
    if (kind === "prose") {
      const ruled = RULING_LINE.exec(line)?.groups?.["id"];
      id = ruled ?? (line.startsWith("#") ? "" : id);
    } else if (kind === "code") {
      current?.code.push(line);
    } else if (kind === "close") {
      if (current) {
        current.isClosed = true;
      }
      current = undefined;
    } else {
      const groups = QUOTE_START.exec(line)?.groups;
      if (groups && id) {
        const start = Number(groups["start"]);
        const end = Number(groups["end"] ?? start);
        current = { id, path: groups["path"] ?? "", start, end, code: [], isClosed: false };
        quotes.push(current);
      }
    }
  }
  return quotes;
}

const quoteLength = ({ start, end, code }: Quote): number => Math.max(code.length, end - start + 1);

/**
 * Why the quotes under the rulings are not short, real ranges. A ruling with no quote is accepted:
 * an audit that began before quotes existed must still move on, and later stages open its cited line.
 */
export function quoteProblems(path: string, tree: string): string[] {
  const quotes = readQuotes(textOf(path));
  const lengthOf = (id: string): number =>
    quotes.filter((quote) => quote.id === id).reduce((sum, quote) => sum + quoteLength(quote), 0);
  return [
    ...quotes
      .filter((quote) => !quote.isClosed)
      .map(({ id }) => `${id}: the fence around its quote is never closed`),
    ...quotes
      .filter(({ start, end }) => end < start)
      .map(({ id, start, end }) => `${id}: ${start}-${end} is not a line range`),
    ...quotes.flatMap(({ id, path: cited, start, end }) =>
      [...new Set([start, end])]
        .map((line) => citationProblem(tree, { path: cited, line }))
        .filter((problem) => problem !== null)
        .map((problem) => `${id}: ${problem}`),
    ),
    ...[...new Set(quotes.map((quote) => quote.id))]
      .filter((id) => lengthOf(id) > MAX_QUOTE_LINES)
      .map(
        (id) =>
          `${id}: quotes ${lengthOf(id)} lines, keep the ${MAX_QUOTE_LINES} or fewer that prove it`,
      ),
  ];
}

/** What is wrong with the fix plan: every confirmed id is planned once, with a fix, a test and a job. */
export function planProblems(path: string, confirmed: string[]): string[] {
  const problems: string[] = [];
  const planned: string[] = [];
  for (const { heading, fields } of sections(path)) {
    const ids = PLAN_LINE.exec(heading)?.groups?.["ids"];
    if (!ids) {
      problems.push(`not a plan heading: ${heading}`);
      continue;
    }
    planned.push(...ids.split(",").map((id) => id.trim()));
    problems.push(...missingFields(ids, PLAN_FIELDS, fields));
  }
  return [
    ...problems,
    ...confirmed.filter((id) => !planned.includes(id)).map((id) => `no fix planned for ${id}`),
    ...planned
      .filter((id) => !confirmed.includes(id))
      .map((id) => `${id} is not a confirmed finding`),
    ...repeated(planned).map((id) => `${id} is planned twice`),
  ];
}
