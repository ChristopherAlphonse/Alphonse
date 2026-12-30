import { readFileSync, realpathSync, statSync } from "node:fs";
import { extname, join, sep } from "node:path";
import { SOURCE_SUFFIXES, TEST_PATHS, pathMatches } from "../state.ts";
import { type Parsed, citationProblem, proseLines, repeated } from "./audit-format.ts";

const ENTRY_PATHS = [
  /(^|\/)route\.[cm]?[jt]sx?$/,
  /(^|\/)pages\/api\/.+\.[cm]?[jt]sx?$/,
  /(^|\/)(middleware|proxy)\.[jt]s$/,
  /(^|\/)(\+server|\+page\.server|\+layout\.server)\.[jt]s$/,
  /(^|\/)server\/(api|routes)\/.+\.[jt]s$/,
  /(^|\/)supabase\/functions\/[^/]+\/index\.[jt]s$/,
  /(^|\/)[A-Za-z0-9]+Controller\.(cs|java|kt|php)$/,
  /(^|\/)[a-z0-9_]+_controller\.rb$/,
  /(^|\/)urls\.py$/,
  /^\.github\/workflows\/[^/]+\.ya?ml$/,
  /(^|\/)\.gitlab-ci\.yml$/,
];
const ENTRY_CODE = [
  /^\s*["']use server["']/m,
  /^\s*@\w+\.(get|post|put|patch|delete|route|websocket)\(/m,
  /\b(app|router|server|fastify|api)\.(get|post|put|patch|delete|all)\(\s*["'`]\//,
  /@(Get|Post|Put|Patch|Delete|Request)Mapping\b/,
  /@Controller\(/,
  /\[Http(Get|Post|Put|Patch|Delete)\b/,
  /\.Map(Get|Post|Put|Patch|Delete)\(/,
  /\b(Bun|Deno)\.serve\(/,
  /\bhttp\.(HandleFunc|ListenAndServe)\(/,
];
const ENTRY_LINE = /^[-*]\s+\[entry\]\s+`?(?<path>[^`]+?)`?\s+->\s+(?<lanes>[a-z, -]+):\s*\S/;
const ENTRY_START = /^\s*[-*]\s+\[entry\]/;
const READ_LINE = /^[-*]\s+\[read\]\s+`?(?<path>[^`]+?):(?<line>\d+)`?\s+\S/;
const READ_START = /^\s*[-*]\s+\[read\]/;

/** A file where input enters the application, and the lanes that have to read it. */
export type Entry = { path: string; lanes: string[] };

/** A file of the audited tree as text, or nothing when it is missing or leads outside the tree. */
export function sourceOf(tree: string, path: string): string {
  try {
    const file = realpathSync(join(tree, path));
    const isInTree = file.startsWith(realpathSync(tree) + sep) && statSync(file).isFile();
    return isInTree ? readFileSync(file, "utf8") : "";
  } catch {
    return "";
  }
}

/**
 * The files that take input by the conventions of common frameworks. It is a floor for the threat
 * map, not the whole list: an unusual framework is only found by the agent that writes the map.
 */
export function detectEntries(files: string[], tree: string): string[] {
  return files.filter((path) => {
    if (pathMatches(path, TEST_PATHS)) {
      return false;
    }
    if (ENTRY_PATHS.some((pattern) => pattern.test(path))) {
      return true;
    }
    if (!SOURCE_SUFFIXES.has(extname(path).toLowerCase())) {
      return false;
    }
    const source = sourceOf(tree, path);
    return ENTRY_CODE.some((pattern) => pattern.test(source));
  });
}

/** Reads the entry points of the threat map. Every file in `detected` must be there, each with a lane. */
export function readEntries(
  path: string,
  { detected, lanes, tree }: { detected: string[]; lanes: string[]; tree: string },
): Parsed<Entry> {
  const items: Entry[] = [];
  const problems: string[] = [];
  for (const line of proseLines(path)) {
    const groups = ENTRY_LINE.exec(line)?.groups;
    if (groups) {
      const named = (groups["lanes"] ?? "").split(",").map((lane) => lane.trim());
      items.push({ path: groups["path"] ?? "", lanes: named.filter(Boolean) });
    } else if (ENTRY_START.test(line)) {
      problems.push(
        `not an entry line, use '- [entry] <path> -> <lane>, <lane>: <guard>': ${line}`,
      );
    }
  }
  const listed = new Set(items.map((entry) => entry.path));
  problems.push(
    ...detected
      .filter((file) => !listed.has(file))
      .map((file) => `${file} takes input and has no [entry] line`),
    ...items
      .map((entry) => citationProblem(tree, { path: entry.path, line: 1 }))
      .filter((problem) => problem !== null),
    ...items.flatMap((entry) =>
      entry.lanes
        .filter((lane) => !lanes.includes(lane))
        .map((lane) => `${entry.path}: ${lane} is not a lane of this audit`),
    ),
    ...repeated(items.map((entry) => entry.path)).map((file) => `${file} is listed twice`),
  );
  return { items, problems };
}

/** The files a stage says it opened, in its `[read]` lines. */
export const filesRead = (path: string): string[] =>
  proseLines(path).flatMap((line) => READ_LINE.exec(line)?.groups?.["path"] ?? []);

/** Why a lane has not read every entry point the threat map gave it. */
export function readingProblems(path: string, wanted: string[], tree: string): string[] {
  const read = new Set<string>();
  const problems: string[] = [];
  for (const line of proseLines(path)) {
    const groups = READ_LINE.exec(line)?.groups;
    if (groups) {
      const { path: file = "" } = groups;
      read.add(file);
      const problem = citationProblem(tree, { path: file, line: Number(groups["line"]) });
      problems.push(...(problem ? [problem] : []));
    } else if (READ_START.test(line)) {
      problems.push(`not a read line, use '- [read] <path:line> <what you found>': ${line}`);
    }
  }
  return [
    ...problems,
    ...wanted
      .filter((file) => !read.has(file))
      .map((file) => `${file} is yours and has no [read] line`),
  ];
}
