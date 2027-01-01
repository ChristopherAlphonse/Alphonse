import { expect, test } from "bun:test";
import { NO_WRITE, WRITE_AREAS } from "../../core/policy.ts";
import { opencodeStageAgents, stageFiles } from "../agents.ts";
import { STAMP } from "../stamp.ts";
import { areaOf, needsSkillTool, pipelineStages } from "../stages.ts";

const EXPLORE_TOOL = "subagent/alphonse-explore";

type OpencodeRule = { action: string; resource: string; effect: string };
type OpencodeAgent = {
  mode: string;
  description: string;
  system: string;
  permissions: OpencodeRule[];
};
const rulesOf = (agent: OpencodeAgent, action: string): OpencodeRule[] =>
  agent.permissions.filter((rule) => rule.action === action);
const editOf = (agent: OpencodeAgent): Record<string, string> =>
  Object.fromEntries(
    rulesOf(agent, "edit").map(({ resource, effect }) => [resource, effect] as const),
  );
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

test("kiro writes one agent per stage, the explore agent, and one guard rules file per write area", () => {
  const files = stageFiles("kiro");
  for (const sid of [...sids, "explore"]) {
    expect(files[`.kiro/agents/alphonse-${sid}.json`]).toBeDefined();
  }
  for (const area of Object.keys(WRITE_AREAS)) {
    expect(files[`.kiro/hooks/alphonse-guard-${area}.json`]).toBeDefined();
  }
  expect(Object.keys(files)).toHaveLength(sids.length + 1 + Object.keys(WRITE_AREAS).length);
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

test("a kiro stage agent is named, stamped, and may start only the explore agent", () => {
  const agent = kiroAgent("build");
  expect(agent.name).toBe("alphonse-build");
  expect(agent.description).toMatch(STAMP);
  expect(agent.tools).toEqual(["read", "write", "shell", "grep", "glob", EXPLORE_TOOL]);
  expect(agent.permissions.rules).toContainEqual({
    capability: "subagent",
    effect: "allow",
    match: ["alphonse-explore"],
  });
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
  expect(lines.find((line) => line.startsWith("tools: "))).toEndWith("Agent(alphonse-explore)");
  expect(text).toContain("You are the alphonse build stage agent.");
  expect(text.endsWith("\n")).toBe(true);
});

const claudeTools = (sid: string): string[] =>
  (
    /^tools: (.*)$/m.exec(stageFiles("claude")[`.claude/agents/alphonse-${sid}.md`] ?? "")?.[1] ??
    ""
  )
    .split(", ")
    .filter(Boolean);

test("claude and opencode give the skill tool only to the stages that need it", () => {
  for (const stage of pipelineStages()) {
    const needed = needsSkillTool(stage);
    const denied = rulesOf(opencodeAgent(stage.sid), "skill");
    expect({ sid: stage.sid, tool: claudeTools(stage.sid).includes("Skill") }).toEqual({
      sid: stage.sid,
      tool: needed,
    });
    expect(denied).toEqual(needed ? [] : [{ action: "skill", resource: "*", effect: "deny" }]);
  }
  expect(claudeTools("build")).toContain("Skill");
  expect(claudeTools("spec")).not.toContain("Skill");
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

test("claude writes one agent per stage plus the explore agent, and nothing else", () => {
  const names = Object.keys(stageFiles("claude"));
  expect(names).toHaveLength(sids.length + 1);
  expect(names).toContain(".claude/agents/alphonse-explore.md");
  for (const name of names) {
    expect(name).toMatch(/^\.claude\/agents\/alphonse-[a-z-]+\.md$/);
  }
});

test("opencode stage agents are subagents with a system prompt, web actions off, and the explore subagent allowed", () => {
  expect(Object.keys(JSON.parse(JSON.stringify(opencodeStageAgents())))).toEqual([
    ...sids.map((sid) => `alphonse-${sid}`),
    "alphonse-explore",
  ]);
  const build = opencodeAgent("build");
  expect(build.mode).toBe("subagent");
  expect(build.description).toMatch(STAMP);
  expect(build.system).toContain("You are the alphonse build stage agent.");
  expect(rulesOf(build, "subagent")).toEqual([
    { action: "subagent", resource: "*", effect: "deny" },
    { action: "subagent", resource: "alphonse-explore", effect: "allow" },
  ]);
  for (const action of ["webfetch", "websearch", "generate_image"]) {
    expect(rulesOf(build, action)).toEqual([{ action, resource: "*", effect: "deny" }]);
  }
  expect(rulesOf(build, "shell")).toEqual([]);
});

test("an opencode stage agent denies every edit except its area, and the no-write files always", () => {
  const build = opencodeAgent("build");
  const edit = editOf(build);
  expect(edit["*"]).toBe("deny");
  for (const glob of WRITE_AREAS["code"] ?? []) {
    expect(edit[glob]).toBe("allow");
  }
  for (const glob of NO_WRITE) {
    expect(edit[glob]).toBe("deny");
  }
  const rules = rulesOf(build, "edit");
  const broadDeny = rules.findIndex((rule) => rule.resource === "*" && rule.effect === "deny");
  const lastAllow = rules.findLastIndex((rule) => rule.effect === "allow");
  const noWrite = rules.findIndex((rule) => NO_WRITE.includes(rule.resource));
  expect(broadDeny).toBeLessThan(lastAllow);
  expect(lastAllow).toBeLessThan(noWrite);
});

test("a stage with a narrower area gets a narrower edit rule", () => {
  expect(editOf(opencodeAgent("review"))["**/.worktrees/**"]).toBeUndefined();
  expect(editOf(opencodeAgent("build"))["**/.worktrees/**"]).toBe("allow");
});

test("the explore agent only reads, on every CLI, and runs on the small model tier", () => {
  const claudeExplore = stageFiles("claude")[".claude/agents/alphonse-explore.md"] ?? "";
  expect(claudeExplore).toContain("tools: Read, Grep, Glob\n");
  expect(claudeExplore).toContain("model: haiku\n");
  expect(claudeExplore).toContain("\nautoCompactWindow: 200000\n");
  expect(claudeExplore).toMatch(STAMP);

  const kiroExplore = kiroAgent("explore");
  expect(kiroExplore.tools).toEqual(["read", "grep", "glob"]);
  expect(kiroExplore.permissions.rules).toEqual([{ capability: "fs_read", effect: "allow" }]);
  expect(kiroExplore.model).toBe("claude-haiku-4.5");
  expect(kiroExplore.hooks.preToolUse[0].command).toContain("alphonse-guard-notes.json");

  const opencodeExplore = opencodeAgent("explore");
  expect(opencodeExplore.mode).toBe("subagent");
  expect(opencodeExplore.permissions).toEqual(
    ["edit", "shell", "subagent", "skill", "webfetch", "websearch", "generate_image"].map(
      (action) => ({
        action,
        resource: "*",
        effect: "deny",
      }),
    ),
  );
});
