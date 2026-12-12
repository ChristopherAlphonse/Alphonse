import { expect, test } from "bun:test";
import { NO_WRITE, WRITE_AREAS } from "../../policy.ts";
import { KIRO_TOOLS, opencodeStageAgents, stageFiles } from "../agents.ts";
import { STAMP } from "../stamp.ts";
import { areaOf, pipelineStages } from "../stages.ts";

type OpencodeAgent = {
  mode: string;
  description: string;
  tools: Record<string, boolean>;
  permission: { edit: Record<string, string>; bash: Record<string, string> };
};
const opencodeAgent = (sid: string): OpencodeAgent => {
  const agents: Record<string, OpencodeAgent> = JSON.parse(JSON.stringify(opencodeStageAgents()));
  const found = agents[`alphonse-${sid}`];
  if (!found) {
    throw new Error(`no opencode agent for ${sid}`);
  }
  return found;
};

const sids = pipelineStages().map((stage) => stage.sid);

test("opencode keeps its stage agents inside opencode.jsonc, so it has no stage files", () => {
  expect(stageFiles("opencode")).toEqual({});
});

test("kiro writes one agent per stage plus one guard rules file per write area", () => {
  const files = stageFiles("kiro");
  for (const sid of sids) {
    expect(files[`.kiro/agents/alphonse-${sid}.json`]).toBeDefined();
  }
  for (const area of Object.keys(WRITE_AREAS)) {
    expect(files[`.kiro/hooks/alphonse-guard-${area}.json`]).toBeDefined();
  }
  expect(Object.keys(files)).toHaveLength(sids.length + Object.keys(WRITE_AREAS).length);
});

test("each kiro guard rules file limits writes to its own area", () => {
  const files = stageFiles("kiro");
  for (const [area, globs] of Object.entries(WRITE_AREAS)) {
    const rules = JSON.parse(files[`.kiro/hooks/alphonse-guard-${area}.json`] ?? "{}");
    expect(rules.write_only).toEqual(globs);
    expect(rules.no_write).toEqual(NO_WRITE);
  }
});

function kiroAgent(sid: string) {
  return JSON.parse(stageFiles("kiro")[`.kiro/agents/alphonse-${sid}.json`] ?? "{}");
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

test("a claude stage agent is markdown with front matter: name, stamped description, tools, then the prompt", () => {
  const text = stageFiles("claude")[".claude/agents/alphonse-build.md"] ?? "";
  const [head = ""] = text.split("\n---\n");
  const lines = head.split("\n");
  expect(lines[0]).toBe("---");
  expect(lines).toContain("name: alphonse-build");
  expect(lines.some((line) => line.startsWith("description: ") && STAMP.test(line))).toBe(true);
  expect(lines.find((line) => line.startsWith("tools: "))).toContain("Bash, Read, Write, Edit");
  expect(text).toContain("You are the alphonse build stage agent.");
  expect(text.endsWith("\n")).toBe(true);
});

test("a claude stage agent gets a model line only when its node names a model the CLI has", () => {
  const files = stageFiles("claude");
  const models = sids.map((sid) =>
    (files[`.claude/agents/alphonse-${sid}.md`] ?? "")
      .split("\n---\n")[0]
      ?.split("\n")
      .find((line) => line.startsWith("model: ")),
  );
  for (const line of models.filter(Boolean)) {
    expect(line).toMatch(/^model: (opus|sonnet|haiku)$/);
  }
});

test("claude writes one agent per stage and nothing else", () => {
  const names = Object.keys(stageFiles("claude"));
  expect(names).toHaveLength(sids.length);
  for (const name of names) {
    expect(name).toMatch(/^\.claude\/agents\/alphonse-[a-z-]+\.md$/);
  }
});

test("opencode stage agents are subagents with web tools off and shell rules from the policy", () => {
  const agents = opencodeAgents();
  expect(Object.keys(agents)).toEqual(sids.map((sid) => `alphonse-${sid}`));
  const build = agents["alphonse-build"];
  expect(build.mode).toBe("subagent");
  expect(build.description).toMatch(STAMP);
  expect(build.tools).toEqual({
    task: false,
    webfetch: false,
    websearch: false,
    codesearch: false,
  });
  expect(build.permission.bash["git merge *"]).toBe("deny");
});

test("an opencode stage agent denies every edit except its area, and the no-write files always", () => {
  const agents = opencodeAgents();
  const edit = agents["alphonse-build"].permission.edit;
  expect(edit["*"]).toBe("deny");
  for (const glob of WRITE_AREAS["code"] ?? []) {
    expect(edit[glob]).toBe("allow");
  }
  for (const glob of NO_WRITE) {
    expect(edit[glob]).toBe("deny");
  }
});

test("a stage with a narrower area gets a narrower edit rule", () => {
  const agents = opencodeAgents();
  expect(agents["alphonse-review"].permission.edit["**/.worktrees/**"]).toBeUndefined();
  expect(agents["alphonse-build"].permission.edit["**/.worktrees/**"]).toBe("allow");
});
