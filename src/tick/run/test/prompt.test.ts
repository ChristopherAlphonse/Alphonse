import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SKILLS_DIR, STAGE_RULES, stageRules } from "../../../job/pipeline/pipeline.ts";
import { isObj, txt } from "../../../lib/value.ts";
import { expectGolden } from "../../../lib/test/golden.ts";
import { stagePrompt } from "../prompt.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..", "..");
const NODES_DIR = join(REPO_ROOT, "nodes");
const JOB_BIN = join(REPO_ROOT, "bin", "job");
const GOLDEN_JOB_ID = "golden-job";
const GOLDEN_PROMPT_FILE = join(import.meta.dir, "fixtures", "stage-prompts.golden.txt");

function normalizePaths(text: string): string {
  return text.replaceAll(JOB_BIN, "<job>").replaceAll(SKILLS_DIR, "<skills>");
}

function tailAfterSharedRules(prompt: string): string {
  const at = prompt.indexOf(STAGE_RULES);
  if (at < 0) {
    throw new Error("stage prompt is missing the shared stage rules");
  }
  return prompt.slice(at + STAGE_RULES.length).trim();
}

function builtInPrompts(): string {
  const nodes = readdirSync(NODES_DIR)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => {
      const parsed: unknown = JSON.parse(readFileSync(join(NODES_DIR, name), "utf8"));
      if (!isObj(parsed)) {
        throw new Error(`${name} must hold an object`);
      }
      const id = txt(parsed["id"]);
      return { id, prompt: stagePrompt(GOLDEN_JOB_ID, id, txt(parsed["hint"])) };
    });
  const build = nodes.find((node) => node.id === "build");
  if (!build) {
    throw new Error("no build node is defined");
  }
  const sections = [
    `=== build full prompt ===\n${normalizePaths(build.prompt)}`,
    ...nodes.map(
      (node) => `=== ${node.id} ===\n${normalizePaths(tailAfterSharedRules(node.prompt))}`,
    ),
  ];
  return `${sections.join("\n\n")}\n`;
}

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

test("a pass that runs as its stage agent gets the job, not a second copy of the agent's rules", () => {
  const prompt = stagePrompt("jb-1", "build", "do the build", " | fix lint", "agent");
  expect(prompt).not.toContain(STAGE_RULES);
  expect(prompt).not.toContain(stageRules("build"));
  expect(prompt).toContain("Do not move the job");
  expect(prompt).toContain("hand it to the alphonse-explore agent");
  expect(prompt).toContain("Stage build: do the build For this job: fix lint");
  expect(prompt.endsWith("Alphonse job jb-1.")).toBe(true);
});

test("the built-in stage prompts match the reviewed golden file", () => {
  expectGolden(GOLDEN_PROMPT_FILE, builtInPrompts());
});
