import {
  type Job,
  SOURCE_SUFFIXES,
  TEST_PATHS,
  baseOf,
  config,
  pathMatches,
  suffix,
} from "../state.ts";
import { changedFiles } from "../repo/repo.ts";

export function sourceAndTests(job: Job, cwd: string): [string[], string[]] {
  const cfg = config();
  const testsP = cfg.test_paths.length ? cfg.test_paths : TEST_PATHS;
  const srcP = cfg.source_paths;
  const files = changedFiles(cwd, baseOf(job));
  const tests = files.filter((file) => pathMatches(file, testsP));
  const src = files.filter(
    (file) =>
      !tests.includes(file) &&
      (srcP.length ? pathMatches(file, srcP) : SOURCE_SUFFIXES.has(suffix(file).toLowerCase())),
  );
  return [src, tests];
}
