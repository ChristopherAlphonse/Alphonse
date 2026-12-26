import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { jobFiles } from "../logic/snapshot.ts";

test("jobFiles lists what the user reads and hides stage status files", () => {
  const dir = mkdtempSync(join(tmpdir(), "alphonse-files-"));
  for (const round of ["round-1", "round-2"]) {
    mkdirSync(join(dir, round));
    writeFileSync(join(dir, round, "checks.md"), "GATE: PASS\n");
    writeFileSync(join(dir, round, "repair.md"), "# What the gate found\n");
  }
  writeFileSync(join(dir, "round-1", "review-code.md"), "VERDICT: PASS\n");
  for (const name of [
    "spec.md", "build-review.md", "lessons.md", "pr-body.md",
    "build.md", "polish.md", "commit.md", "commit-push.md", "job.json",
  ]) {
    writeFileSync(join(dir, name), "x\n");
  } // oxfmt-ignore
  expect(jobFiles(dir)).toEqual([
    "build-review.md",
    "lessons.md",
    "pr-body.md",
    "round-1/review-code.md",
    "spec.md",
  ]);
});
