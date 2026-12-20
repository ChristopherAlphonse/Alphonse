import { expect, test } from "bun:test";
import { NO_WRITE, WRITE_AREAS } from "../../core/policy.ts";
import { KIRO_TOOLS, stageFiles } from "../agents.ts";
import { STAMP } from "../stamp.ts";
import { areaOf, pipelineStages } from "../stages.ts";

const sids = pipelineStages().map((stage) => stage.sid);

test("kiro writes one agent per stage, the explore agent, and one guard rules file per write area", () => {
  const files = stageFiles();
  for (const sid of [...sids, "explore"]) {
    expect(files[`.kiro/agents/alphonse-${sid}.json`]).toBeDefined();
  }
  for (const area of Object.keys(WRITE_AREAS)) {
    expect(files[`.kiro/hooks/alphonse-guard-${area}.json`]).toBeDefined();
  }
  expect(Object.keys(files)).toHaveLength(sids.length + 1 + Object.keys(WRITE_AREAS).length);
});

test("each kiro guard rules file limits writes to its own area", () => {
  const files = stageFiles();
  for (const [area, globs] of Object.entries(WRITE_AREAS)) {
    const rules = JSON.parse(files[`.kiro/hooks/alphonse-guard-${area}.json`] ?? "{}");
    expect(rules.write_only).toEqual(globs);
    expect(rules.no_write).toEqual(NO_WRITE);
  }
});

function kiroAgent(sid: string) {
  return JSON.parse(stageFiles()[`.kiro/agents/alphonse-${sid}.json`] ?? "{}");
}

test("a kiro stage agent is named, stamped, and cannot spawn sub-agents", () => {
  const agent = kiroAgent("build");
  expect(agent.name).toBe("alphonse-build");
  expect(agent.description).toMatch(STAMP);
  expect(agent.tools).toEqual(KIRO_TOOLS.filter((tool) => tool !== "subagent"));
  expect(KIRO_TOOLS).toContain("subagent");
});

test("a kiro stage agent runs the guard of its own write area and limits fs_write to it", () => {
  for (const sid of ["build", "spec", "review"]) {
    const area = areaOf(sid);
    const agent = kiroAgent(sid);
    expect(agent.hooks.preToolUse[0].command).toContain(`alphonse-guard-${area}.json`);
    const write = agent.permissions.rules.find(
      (rule: { capability: string; effect: string }) =>
        rule.capability === "fs_write" && rule.effect === "allow",
    );
    expect(write.match).toEqual(WRITE_AREAS[area]);
  }
});

test("a kiro stage agent's prompt is the stage prompt, on the model tier its node asks for", () => {
  const agent = kiroAgent("build");
  expect(agent.prompt).toContain("You are the alphonse build stage agent.");
  expect(agent.model).toMatch(/^claude-/);
  expect(agent.resources).toEqual([]);
});

test("a stage with a narrower area gets a narrower fs_write rule", () => {
  const writeMatch = (sid: string): string[] =>
    kiroAgent(sid).permissions.rules.find(
      (rule: { capability: string; effect: string }) =>
        rule.capability === "fs_write" && rule.effect === "allow",
    ).match;
  expect(writeMatch("review")).not.toContain("**/.worktrees/**");
  expect(writeMatch("build")).toContain("**/.worktrees/**");
});

test("the explore agent only reads and runs on the small model tier", () => {
  const kiroExplore = kiroAgent("explore");
  expect(kiroExplore.tools).toEqual(["read", "grep", "glob"]);
  expect(kiroExplore.permissions.rules).toEqual([{ capability: "fs_read", effect: "allow" }]);
  expect(kiroExplore.model).toBe("claude-haiku-4.5");
  expect(kiroExplore.hooks.preToolUse[0].command).toContain("alphonse-guard-notes.json");
});
