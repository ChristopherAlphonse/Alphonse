import { afterAll, beforeAll, expect, test } from "bun:test";
import { JOB, TICK } from "../../core/env.ts";
import { answer, inRoot, makeRoot, removeRoot, src } from "../../test/fixture.ts";
import { stageFiles } from "../agents.ts";
import { guardFiles } from "../guard.ts";
import { policyFiles } from "../policy-files.ts";
import { GENERATED_NOTICE } from "../shared.ts";

test("every file a policy writes ends with a newline and is the same on a second call", () => {
  const first = policyFiles();
  expect(policyFiles()).toEqual(first);
  for (const [rel, text] of Object.entries(first)) {
    expect(text.length, rel).toBeGreaterThan(0);
    expect(text.endsWith("\n"), rel).toBe(true);
  }
});

test("every generated file that allows comments opens with the do-not-edit notice", () => {
  for (const [rel, text] of Object.entries(policyFiles())) {
    if (rel.endsWith(".json")) {
      expect(text).not.toContain(GENERATED_NOTICE);
      continue;
    }
    const lines = text.split("\n");
    const first = lines[0]?.startsWith("#!") ? 1 : 0;
    expect(lines[first]).toBe(`// ${GENERATED_NOTICE}`);
  }
});

test("kiro writes the orchestrator agent, the guard and every stage agent", () => {
  const files = policyFiles();
  const [guard] = guardFiles();
  for (const rel of Object.keys(guard)) {
    expect(files[rel]).toBe(guard[rel]);
  }
  for (const rel of Object.keys(stageFiles())) {
    expect(files[rel]).toBeDefined();
  }
  expect(files[".kiro/agents/alphonse.json"]).toBeDefined();
});

test("the kiro orchestrator agent carries the guard, the handoff hook and write access everywhere", () => {
  const files = policyFiles();
  const agent = JSON.parse(files[".kiro/agents/alphonse.json"] ?? "{}");
  expect(agent.name).toBe("alphonse");
  expect(agent.resources).toEqual(["skill://.kiro/skills/alphonse/SKILL.md"]);
  expect(agent.hooks.preToolUse).toHaveLength(1);
  const [setup, handoff] = agent.hooks.agentSpawn;
  expect(setup.command).toContain(TICK);
  expect(setup.command).toMatch(/setup kiro > \/dev\/null$/);
  expect(handoff.command).toContain(JOB);
  expect(handoff.command).toMatch(/handoff$/);
  const write = agent.permissions.rules.find(
    (rule: { capability: string; effect: string }) =>
      rule.capability === "fs_write" && rule.effect === "allow",
  );
  expect(write.match).toBeUndefined();
});

test("the orchestrator agent is not stamped as a generated stage agent, so a rewrite keeps a backup", () => {
  const files = policyFiles();
  expect(files[".kiro/agents/alphonse.json"]).not.toMatch(/alphonse-gen v\d+/);
});

let root = "";
beforeAll(() => {
  root = makeRoot();
});
afterAll(() => removeRoot(root));

test("written to disk, the stage agents are recognised as ours, the orchestrator agent is not", () => {
  const written = (): string[] =>
    answer(
      inRoot(
        root,
        `import { policyFiles } from ${src("tick/files/policy-files.ts")};
         import { isStamped } from ${src("tick/files/stamped.ts")};
         import { mkdirSync, writeFileSync } from "node:fs";
         import { dirname, join } from "node:path";
         const ours = [];
         for (const [rel, text] of Object.entries(policyFiles())) {
           const path = join(process.cwd(), rel);
           mkdirSync(dirname(path), { recursive: true });
           writeFileSync(path, text);
           if (isStamped(path)) ours.push(rel);
         }
         console.log(JSON.stringify(ours.sort()));`,
      ),
    );
  const ours = written();
  expect(ours.every((rel) => rel.startsWith(".kiro/agents/alphonse-"))).toBe(true);
  expect(ours).toContain(".kiro/agents/alphonse-build.json");
  expect(ours).not.toContain(".kiro/agents/alphonse.json");
});
