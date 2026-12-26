import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STAGE_RULES } from "../../../job/pipeline/pipeline.ts";
import { answer, inRoot, makeRoot, removeRoot, src } from "../../test/fixture.ts";
import { areaOf, pickModel, pipelineStages, skillText, stagePrompt } from "../stages.ts";

test("pipelineStages lists each stage once, in workflow order, and leaves out the gate", () => {
  const ids = pipelineStages().map((stage) => stage.sid);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).not.toContain("gate");
  expect(ids).toContain("repair");
  expect(ids.indexOf("spec")).toBeLessThan(ids.indexOf("build"));
  expect(ids.indexOf("build")).toBeLessThan(ids.indexOf("ship"));
});

test("a stage's skill comes from its node, and a stage with no skill gets an empty one", () => {
  const stages = Object.fromEntries(pipelineStages().map((stage) => [stage.sid, stage.skill]));
  expect(stages["build"]).toBe("swe");
  expect(stages["scope"]).toBe("");
});

test("areaOf gives where a stage may write, and notes when the node says nothing", () => {
  expect(areaOf("build")).toBe("code");
  expect(areaOf("spec")).toBe("planning");
  expect(areaOf("review")).toBe("notes");
  expect(areaOf("no-such-stage")).toBe("notes");
});

test("pickModel takes the first tier of the stage that the table knows, or empty", () => {
  const table = { large: "big", mid: "middle", small: "tiny" };
  expect(pickModel(table, "build")).not.toBe("");
  expect(Object.values(table)).toContain(pickModel(table, "build"));
  expect(pickModel({}, "build")).toBe("");
  expect(pickModel(table, "no-such-stage")).toBe("");
});

test("skillText reads and trims a shipped skill, and is empty for no skill", () => {
  expect(skillText("")).toBe("");
  const text = skillText("swe");
  expect(text.length).toBeGreaterThan(0);
  expect(text).toBe(text.trim());
});

test("a stage prompt opens with the shared rules and names its stage", () => {
  const prompt = stagePrompt({ sid: "review", skill: "", brief: "" }, "notes");
  expect(prompt.startsWith(STAGE_RULES)).toBe(true);
  expect(prompt).toContain("You are the alphonse review stage agent.");
});

test("a stage prompt adds the brief and the skill text only when it has them", () => {
  const bare = stagePrompt({ sid: "review", skill: "", brief: "" }, "notes");
  expect(bare).not.toContain("Stage brief:");
  expect(bare).not.toContain("Your skill,");
  const full = stagePrompt({ sid: "build", skill: "swe", brief: "keep it small" }, "code");
  expect(full).toContain("Stage brief: keep it small");
  expect(full).toContain(`Your skill, swe:\n\n${skillText("swe")}`);
});

test("only a code stage is told to read the repo's conventions first", () => {
  const edits = "Before you edit a file, read the repo's own conventions";
  expect(stagePrompt({ sid: "build", skill: "", brief: "" }, "code")).toContain(edits);
  expect(stagePrompt({ sid: "build", skill: "", brief: "" }, "notes")).not.toContain(edits);
});

test("each area says where the agent may write", () => {
  const stage = { sid: "x", skill: "", brief: "" };
  expect(stagePrompt(stage, "planning")).toContain("You may write only files under .planning/.");
  expect(stagePrompt(stage, "notes")).toContain(
    "You may write only your own notes in the job folder under .planning/alphonse/jobs/.",
  );
  expect(stagePrompt(stage, "code")).toContain("the job's worktree under .worktrees/");
  expect(stagePrompt(stage, "code")).toContain("never git commit, git push, force-push, merge");
});

test("every stage is told to cd into the worktree in the same command as git", () => {
  for (const sid of ["build", "commit-push", "review"]) {
    expect(stagePrompt({ sid, skill: "", brief: "" }, "code")).toContain(
      "run git as `cd <worktree> && git ...` in one command",
    );
  }
});

test("only commit-push may commit, push or open the PR or MR", () => {
  const prompt = stagePrompt({ sid: "commit-push", skill: "", brief: "" }, "notes");
  expect(prompt).toContain("only after pr-body.md is written");
  expect(prompt).toContain("`gh pr create --body-file`");
  expect(prompt).toContain("never force-push or merge");
  for (const sid of ["build", "repair", "polish", "review", "ship"]) {
    const other = stagePrompt({ sid, skill: "", brief: "" }, "code");
    expect(other).toContain("never git commit, git push, force-push, merge, or open a PR or MR");
    expect(other).toContain("only a commit-push stage may push");
  }
});

let root = "";
beforeAll(() => {
  root = makeRoot();
  mkdirSync(join(root, ".planning", "alphonse"), { recursive: true });
});
afterAll(() => removeRoot(root));

const stagesIn = (): string[] =>
  answer(
    inRoot(
      root,
      `import { pipelineStages } from ${src("tick/files/stages.ts")};
       console.log(JSON.stringify(pipelineStages().map((s) => s.sid)));`,
    ),
  );
const pipeline = (stages: object[], build: string[]) =>
  writeFileSync(
    join(root, ".planning", "alphonse", "pipeline.json"),
    JSON.stringify({ stages, order: { build } }),
  );

test("a custom stage in pipeline.json becomes a stage agent", () => {
  pipeline(
    [{ id: "docs-check", workflow: "build", label: "Docs", brief: "check docs" }],
    ["spec", "build", "docs-check", "ship"],
  );
  expect(stagesIn()).toContain("docs-check");
});

test("a stage id that would clash with the generated guard file is refused", () => {
  pipeline(
    [{ id: "guard", workflow: "build", label: "G", brief: "b" }],
    ["spec", "build", "guard", "ship"],
  );
  const run = inRoot(
    root,
    `import { pipelineStages } from ${src("tick/files/stages.ts")}; pipelineStages();`,
  );
  expect(run.code).not.toBe(0);
  expect(run.err).toContain("stage id would clash with a generated file: alphonse-guard");
});
