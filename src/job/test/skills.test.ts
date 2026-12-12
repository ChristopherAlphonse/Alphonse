import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { missingSkills } from "../pipeline/pipeline.ts";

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
