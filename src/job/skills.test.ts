import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SKILLS_DIR, missingSkills } from "./pipeline.ts";

test("a skill is present only with a SKILL.md in the skills folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "skills-"));
  mkdirSync(join(dir, "present"));
  writeFileSync(join(dir, "present", "SKILL.md"), "x");
  mkdirSync(join(dir, "no-file"));
  expect(missingSkills(["present", "no-file", "absent", "Bad Name", "present"], dir)).toEqual([
    "Bad Name",
    "absent",
    "no-file",
  ]);
});

test("the harness-proposer skill ships, stays read-only and names every CLI", () => {
  expect(missingSkills(["harness-proposer"])).toEqual([]);
  const text = readFileSync(join(SKILLS_DIR, "harness-proposer", "SKILL.md"), "utf8");
  for (const cli of ["claude", "opencode", "kiro"]) {
    expect(text).toContain(cli);
  }
  expect(text).toContain("Use `rg` alone");
  expect(text).toContain("Do not edit the harness yourself");
  expect(text).toContain("Do not touch `policy/*`");
});
