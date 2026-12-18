import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git, gitFiles } from "../repo/repo.ts";
import { type Job, SPEC_FILE, TEST_PATHS, baseOf, config, jobdir, pathMatches } from "../state.ts";
import { specApproved } from "./human.ts";

const SKIP_MARKER =
  /\b(?:(?:it|test|describe|context)\.(?:skip|only|todo)|x(?:it|describe|test)|f(?:it|describe))\s*\(|@pytest\.mark\.(?:skip|xfail)|\bt\.Skip\(|\[(?:Ignore|Fact\(Skip\s*=)|@Disabled\b|@Ignore\b/;

const STATUS_DELETED = "D";
const LITERAL_PATHS = { ...process.env, GIT_LITERAL_PATHSPECS: "1" };
const PATCH_FILE = /^diff --git a\/(?<path>.+) b\//;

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
    const header = PATCH_FILE.exec(line);
    if (header) {
      current = header.groups?.["path"] ?? "";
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
  const isTest = (path: string): boolean => pathMatches(path, patterns);
  const tracked = gitFiles(["diff", "--name-only", "--no-renames", "-z", base], cwd).filter(isTest);
  const fresh = gitFiles(["ls-files", "--others", "--exclude-standard", "-z"], cwd).filter(isTest);
  const scoped = (args: string[]): string =>
    tracked.length ? git([...args, base, "--", ...tracked], cwd, LITERAL_PATHS).stdout : "";
  const freshFiles = Object.fromEntries(
    fresh
      .filter((path) => existsSync(join(cwd, path)))
      .map((path) => [path, readFileSync(join(cwd, path), "utf8")]),
  );
  return readTestChanges(
    scoped(["diff", "--name-status", "--no-renames"]),
    scoped(["diff", "--no-renames", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "-U0"]),
    freshFiles,
  );
}

export function testsAllowedBySpec(job: Job): (path: string) => boolean {
  if (!specApproved(job)) {
    return () => false;
  }
  const spec = readFileSync(join(jobdir(job.id), SPEC_FILE), "utf8");
  return (path) => spec.includes(path);
}

export function oracleProblems(job: Job, cwd: string): string[] {
  const allowed = testsAllowedBySpec(job);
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
