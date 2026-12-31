import { afterAll, beforeAll, expect, test } from "bun:test";
import { CLAUDE_SETTINGS, JOB, SETUP_HOOK_MARK, TICK } from "../../core/env.ts";
import { NO_WRITE, claudeRules, opencodePolicies, opencodeRules } from "../../core/policy.ts";
import { answer, inRoot, makeRoot, removeRoot, src } from "../../test/fixture.ts";
import { stageFiles } from "../agents.ts";
import { guardFiles } from "../guard.ts";
import { policyFiles } from "../policy-files.ts";
import { GENERATED_NOTICE, noticeBlock, withoutNotice } from "../shared.ts";

test("every file a policy writes ends with a newline and is the same on a second call", () => {
  for (const harness of ["claude", "opencode", "kiro"] as const) {
    const first = policyFiles(harness);
    expect(policyFiles(harness)).toEqual(first);
    for (const [rel, text] of Object.entries(first)) {
      expect(text.length, rel).toBeGreaterThan(0);
      expect(text.endsWith("\n"), rel).toBe(true);
    }
  }
});

test("claude settings carry the permission rules, the hooks and the status line", () => {
  const settings = JSON.parse(policyFiles("claude")[CLAUDE_SETTINGS] ?? "{}");
  expect(settings.permissions.deny).toEqual(claudeRules("deny"));
  expect(settings.permissions.ask).toEqual(claudeRules("ask"));
  expect(settings.permissions.allow).toEqual(claudeRules("allow"));
  expect(Object.keys(settings.hooks).sort()).toEqual(["PostToolUse", "PreToolUse", "SessionStart"]);
  expect(settings.statusLine.command).toContain(".claude/hooks/alphonse-status.ts");
});

test("claude deny rules use Edit paths only, since Edit rules cover Write", () => {
  const deny = claudeRules("deny");
  expect(deny.filter((rule) => rule.startsWith("Write("))).toEqual([]);
  expect(deny).toEqual(expect.arrayContaining(NO_WRITE.map((glob) => `Edit(${glob})`)));
});

test("the claude session start hooks refresh the policy and print the handoff, both marked as ours", () => {
  const settings = JSON.parse(policyFiles("claude")[CLAUDE_SETTINGS] ?? "{}");
  const [setup, handoff] = settings.hooks.SessionStart[0].hooks;
  expect(setup.command.startsWith(SETUP_HOOK_MARK)).toBe(true);
  expect(setup.command).toContain("setup claude > /dev/null");
  expect(setup.command).toContain(TICK);
  expect(handoff.command.startsWith(SETUP_HOOK_MARK)).toBe(true);
  expect(handoff.command).toMatch(/handoff$/);
  expect(handoff.command).toContain(JOB);
});

test("editing pipeline.json runs the pipeline check, and any other edit passes", () => {
  const settings = JSON.parse(policyFiles("claude")[CLAUDE_SETTINGS] ?? "{}");
  const [post] = settings.hooks.PostToolUse;
  expect(post.matcher).toBe("Edit|Write");
  const command: string = post.hooks[0].command;
  expect(command).toContain("grep -q 'alphonse/pipeline.json' || exit 0;");
  expect(command).toContain("pipeline check >&2 || exit 2");
});

test("claude also writes the guard, the status script and every stage agent", () => {
  const files = policyFiles("claude");
  const [guard] = guardFiles("claude");
  for (const rel of Object.keys(guard)) {
    expect(files[rel]).toBe(guard[rel]);
  }
  expect(files[".claude/hooks/alphonse-status.ts"]?.length).toBeGreaterThan(0);
  for (const rel of Object.keys(stageFiles("claude"))) {
    expect(files[rel]).toBeDefined();
  }
});

test("every generated file that allows comments opens with the do-not-edit notice", () => {
  for (const harness of ["claude", "opencode", "kiro"] as const) {
    for (const [rel, text] of Object.entries(policyFiles(harness))) {
      if (rel.endsWith(".json")) {
        expect(text).not.toContain(GENERATED_NOTICE);
        continue;
      }
      const lines = text.split("\n");
      if (rel.endsWith(".md")) {
        expect(lines[0]).toBe("---");
        expect(lines[lines.indexOf("---", 1) + 1]).toBe(`<!-- ${GENERATED_NOTICE} -->`);
      } else {
        const first = lines[0]?.startsWith("#!") ? 1 : 0;
        expect(lines.slice(first, first + 2)).toEqual(["/*", ` * ${GENERATED_NOTICE}`]);
        expect(text.split(GENERATED_NOTICE)).toHaveLength(2);
      }
    }
  }
});

test("opencode.jsonc holds only the permissions, agents and policies, which is what marks it as ours", () => {
  const files = policyFiles("opencode");
  const text = files["opencode.jsonc"] ?? "";
  expect(text.startsWith(noticeBlock())).toBe(true);
  const cfg = JSON.parse(withoutNotice(text));
  expect(Object.keys(cfg).sort()).toEqual(["agents", "permissions", "policies"]);
  expect(cfg.permissions).toEqual(opencodeRules());
  expect(cfg.policies).toEqual(opencodePolicies());
  expect(Object.keys(cfg.agents).every((name) => name.startsWith("alphonse-"))).toBe(true);
  expect(files[".opencode/plugins/alphonse-guard.js"]).toContain("alphonse.guard");
});

test("the kiro orchestrator agent carries the guard, the handoff hook and write access everywhere", () => {
  const files = policyFiles("kiro");
  const agent = JSON.parse(files[".kiro/agents/alphonse.json"] ?? "{}");
  expect(agent.name).toBe("alphonse");
  expect(agent.resources).toEqual(["skill://.kiro/skills/alphonse/SKILL.md"]);
  expect(agent.hooks.preToolUse).toHaveLength(1);
  expect(agent.hooks.agentSpawn).toHaveLength(2);
  const write = agent.permissions.rules.find(
    (rule: { capability: string; effect: string }) =>
      rule.capability === "fs_write" && rule.effect === "allow",
  );
  expect(write.match).toBeUndefined();
});

test("the orchestrator agent is not stamped as a generated stage agent, so a rewrite keeps a backup", () => {
  const files = policyFiles("kiro");
  expect(files[".kiro/agents/alphonse.json"]).not.toMatch(/alphonse-gen v\d+/);
});

let root = "";
beforeAll(() => {
  root = makeRoot();
});
afterAll(() => removeRoot(root));

test("written to disk, the stage agents and opencode.jsonc are recognised as ours, the claude settings are not", () => {
  const written = (harness: string): string[] =>
    answer(
      inRoot(
        root,
        `import { policyFiles } from ${src("tick/files/policy-files.ts")};
         import { isStamped } from ${src("tick/files/stamped.ts")};
         import { mkdirSync, writeFileSync } from "node:fs";
         import { dirname, join } from "node:path";
         const ours = [];
         for (const [rel, text] of Object.entries(policyFiles(${JSON.stringify(harness)}))) {
           const path = join(process.cwd(), rel);
           mkdirSync(dirname(path), { recursive: true });
           writeFileSync(path, text);
           if (isStamped(path)) ours.push(rel);
         }
         console.log(JSON.stringify(ours.sort()));`,
      ),
    );
  expect(written("claude").every((rel) => rel.startsWith(".claude/agents/alphonse-"))).toBe(true);
  expect(written("claude")).not.toContain(CLAUDE_SETTINGS);
  expect(written("opencode")).toEqual(["opencode.jsonc"]);
  expect(written("kiro")).toContain(".kiro/agents/alphonse-build.json");
  expect(written("kiro")).not.toContain(".kiro/agents/alphonse.json");
});
