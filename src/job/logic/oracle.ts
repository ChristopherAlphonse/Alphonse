import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Job, SPEC_FILE, TEST_PATHS, baseOf, config, jobdir, pathMatches } from "../state.ts";
import { BARE_PATCH, diffOf, patchPath, readFresh, splitChanged } from "./diff-text.ts";
import { specApproved } from "./human.ts";

const SKIP_MARKER =
  /\b(?:(?:it|test|describe|context)\.(?:skip|only|todo)|x(?:it|describe|test)|f(?:it|describe))\s*\(|@pytest\.mark\.(?:skip|xfail)|\bt\.Skip\(|\[(?:Ignore|Fact\(Skip\s*=)|@Disabled\b|@Ignore\b/;

const STATUS_DELETED = "D";

export type TestChanges = { deleted: string[]; weakened: string[]; skipped: string[] };

const isRemovedLine = (line: string): boolean => line.startsWith("-") && !line.startsWith("---");
const isAddedLine = (line: string): boolean => line.startsWith("+") && !line.startsWith("+++");

export function readTestChanges(
  nameStatus: string,
  patch: string,
  freshFiles: Record<string, string>,
): TestChanges {
  const deleted = nameStatus
    .split("\n")
    .map((line) => line.split("\t"))
    .filter(([status]) => status === STATUS_DELETED)
    .map(([, path]) => path ?? "")
    .filter(Boolean);
  const weakened = new Set<string>();
  const skipped = new Set<string>();
  let current = "";
  for (const line of patch.split("\n")) {
    const path = patchPath(line);
    if (path !== null) {
      current = path;
      continue;
    }
    const isOwnRemoval = isRemovedLine(line) && !deleted.includes(current);
    if (isOwnRemoval) {
      weakened.add(current);
    } else if (isAddedLine(line) && SKIP_MARKER.test(line)) {
      skipped.add(current);
    }
  }
  for (const [path, text] of Object.entries(freshFiles)) {
    if (text.split("\n").some((line) => SKIP_MARKER.test(line))) {
      skipped.add(path);
    }
  }
  return { deleted, weakened: [...weakened].sort(), skipped: [...skipped].sort() };
}

function testPatterns(): string[] {
  const cfg = config();
  return cfg.test_paths.length ? cfg.test_paths : TEST_PATHS;
}

export function testChanges(cwd: string, base: string): TestChanges {
  const patterns = testPatterns();
  const { tracked, fresh } = splitChanged(cwd, base, (path) => pathMatches(path, patterns));
  return readTestChanges(
    diffOf(cwd, base, tracked, ["--name-status"]),
    diffOf(cwd, base, tracked, BARE_PATCH),
    readFresh(cwd, fresh),
  );
}

/** Whether the approved spec names a path, which is how a user lets a job past a gate rule for that file. */
export function allowedBySpec(job: Job): (path: string) => boolean {
  if (!specApproved(job)) {
    return () => false;
  }
  const spec = readFileSync(join(jobdir(job.id), SPEC_FILE), "utf8");
  return (path) => spec.includes(path);
}

export function oracleProblems(job: Job, cwd: string): string[] {
  const allowed = allowedBySpec(job);
  const changes = testChanges(cwd, baseOf(job));
  const kinds: [string, string[]][] = [
    ["deleted test files", changes.deleted],
    ["removed or changed lines in existing tests", changes.weakened],
    ["skip or only markers added", changes.skipped],
  ];
  return kinds
    .map(([label, paths]) => [label, paths.filter((path) => !allowed(path))] as const)
    .filter(([, paths]) => paths.length)
    .map(([label, paths]) => `${label}: ${paths.join(", ")}`);
}
