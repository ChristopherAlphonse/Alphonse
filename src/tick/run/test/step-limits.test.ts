import { expect, test } from "bun:test";
import { opencodeStageAgents, stageFiles } from "../../files/agents.ts";
import { pipelineStages } from "../../files/stages.ts";
import { obj } from "../../../lib/value.ts";
import { stepLimit } from "../../core/steps.ts";
import { stageArgv } from "../argv.ts";
import { opencodePassConfig, passEnv } from "../compaction.ts";

const LIMITED = ["build-review", "explore", "report", "scope", "ship"];
const sids = [...pipelineStages().map(({ sid }) => sid), "explore"];
const configOf = (env: NodeJS.ProcessEnv) => JSON.parse(env["OPENCODE_CONFIG_CONTENT"] ?? "null");

test("exactly the five read-and-report agents have a step limit; stages that write code do not", () => {
  expect(sids.filter((sid) => stepLimit(sid) !== undefined).sort()).toEqual(LIMITED);
});

test("the limit reaches the generated agent of every CLI that has one", () => {
  const claude = stageFiles("claude");
  const opencode = opencodeStageAgents();
  for (const sid of sids) {
    const limit = stepLimit(sid);
    const turns = /^maxTurns: (\d+)$/m.exec(claude[`.claude/agents/alphonse-${sid}.md`] ?? "")?.[1];
    expect(`${sid} ${turns}`).toBe(`${sid} ${limit}`);
    const { steps } = obj(opencode[`alphonse-${sid}`]);
    expect(`${sid} ${JSON.stringify(steps)}`).toBe(`${sid} ${limit}`);
  }
});

test("kiro has no step setting, so its agents carry none", () => {
  for (const text of Object.values(stageFiles("kiro"))) {
    expect(text).not.toMatch(/"(steps|maxTurns)"/);
  }
});

test("a loop pass is limited too: a flag on claude, the stage agent's own steps on opencode", () => {
  const limit = stepLimit("ship") ?? 0;
  expect(limit).toBeGreaterThan(0);
  const claude = stageArgv(undefined, "claude", "go", { steps: limit });
  expect(claude.slice(-3)).toEqual(["--max-turns", String(limit), "go"]);
  expect(stageArgv(undefined, "claude", "go")).not.toContain("--max-turns");
  expect(opencodePassConfig("opencode", "ship", "alphonse-ship")).toEqual({
    agents: { "alphonse-ship": { mode: "primary" } },
  });
  expect(obj(opencodeStageAgents()["alphonse-ship"])["steps"]).toBe(limit);
});

test("a pass with no stage agent puts the limit on opencode's default agent, and sets nothing elsewhere", () => {
  expect(opencodePassConfig("opencode", "ship")).toEqual({
    agents: { build: { steps: stepLimit("ship") ?? 0 } },
  });
  expect(opencodePassConfig("opencode", "build")).toEqual({});
  expect(opencodePassConfig("claude", "ship")).toEqual({});
  expect(opencodePassConfig("claude", "ship", "alphonse-ship")).toEqual({});
});

test("OpenCode config the user already passes is kept, with Alphonse's keys merged over it", () => {
  const inherited = {
    OPENCODE_CONFIG_CONTENT:
      '{"model": "x/y", "agents": {"build": {"model": "a/b"}}, "compaction": {"keep": {"tokens": 9}, "buffer": 1},}',
  };
  const applied = {
    env: {},
    settings: [],
    opencode: { compaction: { auto: true, buffer: "30%" } },
  };
  expect(configOf(passEnv(inherited, applied, { agents: { build: { steps: 5 } } }))).toEqual({
    model: "x/y",
    agents: { build: { model: "a/b", steps: 5 } },
    compaction: { keep: { tokens: 9 }, auto: true, buffer: "30%" },
  });
  expect(passEnv(inherited, null)).toEqual(inherited);
});
