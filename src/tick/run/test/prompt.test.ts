import { expect, test } from "bun:test";
import { STAGE_RULES, stageRules } from "../../../job/pipeline/pipeline.ts";
import { stagePrompt } from "../prompt.ts";

test("the brief is the fixed rules, then the stage and its hint, then the stage's own rules, then the job", () => {
  const prompt = stagePrompt("jb-1", "build", "do the build");
  const at = (text: string) => prompt.indexOf(text);
  expect(at("Write only the files your stage names")).toBe(0);
  expect(at("Do not move the job")).toBeGreaterThan(at("Write the stage's files"));
  expect(at(STAGE_RULES)).toBeGreaterThan(at("Do not move the job"));
  expect(at("Stage build: do the build")).toBeGreaterThan(at(STAGE_RULES));
  expect(at(stageRules("build"))).toBeGreaterThan(at("Stage build: do the build"));
  expect(prompt.endsWith("Alphonse job jb-1.")).toBe(true);
});

test("a stage with no rules of its own adds no empty gap", () => {
  const prompt = stagePrompt("jb-1", "no-such-stage", "hint");
  expect(stageRules("no-such-stage")).toBe("");
  expect(prompt).not.toContain("  ");
  expect(prompt).toContain("Stage no-such-stage: hint Alphonse job jb-1.");
});

test("each part is separated by one space and the whole brief is one line per part", () => {
  const prompt = stagePrompt("j", "build", "h");
  expect(prompt).not.toMatch(/ {2}/);
  expect(
    prompt.startsWith(
      "Write only the files your stage names in the job folder, each with its STATUS line first; a stage that reports with `job status` writes no file. Do not move",
    ),
  ).toBe(true);
});

test("the brief sends wide searches to the read-only explore agent, in the part every job shares", () => {
  const prompt = stagePrompt("jb-1", "build", "do the build");
  const at = (text: string) => prompt.indexOf(text);
  expect(at("hand it to the alphonse-explore agent")).toBeGreaterThan(0);
  expect(at("hand it to the alphonse-explore agent")).toBeLessThan(at("Stage build:"));
});
