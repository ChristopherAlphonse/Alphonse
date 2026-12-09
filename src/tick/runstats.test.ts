import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatTally, loadRuns, tally, variantOf } from "./runstats.ts";

function fakeRun(root: string, name: string, passed: boolean, policy: string, harness = "claude") {
  const dir = join(root, name);
  mkdirSync(join(dir, "harness"), { recursive: true });
  writeFileSync(join(dir, "harness", "p.json"), policy);
  writeFileSync(
    join(dir, "result.json"),
    JSON.stringify({ harness, job: "j", stage: "build", passed }),
  );
}

test("runs share a variant only when their harness files are identical", () => {
  const root = mkdtempSync(join(tmpdir(), "runs-"));
  fakeRun(root, "a", true, "one");
  fakeRun(root, "b", false, "one");
  fakeRun(root, "c", true, "two");
  expect(variantOf(join(root, "a"))).toBe(variantOf(join(root, "b")));
  expect(variantOf(join(root, "a"))).not.toBe(variantOf(join(root, "c")));
});

test("pass rates are counted per CLI and variant, and a folder without a result is skipped", () => {
  const root = mkdtempSync(join(tmpdir(), "runs-"));
  fakeRun(root, "a", true, "one");
  fakeRun(root, "b", false, "one");
  fakeRun(root, "c", true, "one", "kiro");
  mkdirSync(join(root, "unfinished"));
  const table = tally(loadRuns(root));
  const [claude, kiro] = [...table.values()];
  expect(claude).toEqual({ runs: 2, passed: 1, refusals: 0, tokens: null });
  expect(kiro).toEqual({ runs: 1, passed: 1, refusals: 0, tokens: null });
  expect(formatTally(table)).toContain("1/2\t50%\trefusals 0\ttokens n/a");
});

test("an empty or missing folder reports no runs", () => {
  expect(formatTally(tally(loadRuns("/nonexistent-runs")))).toBe("no runs recorded");
});
