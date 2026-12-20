import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { BIN, ROOT } from "../../core/env.ts";
import { BLOCKED, NO_WRITE, WRITE_AREAS } from "../../core/policy.ts";
import { GUARD_DIR, guardCommand, guardFiles, guardRules, kiroHooks } from "../guard.ts";

test("guard rules carry the shell policy, the no-write list and the write-only globs", () => {
  const rules = JSON.parse(guardRules(["**/.worktrees/**"]));
  expect(rules.no_write).toEqual(NO_WRITE);
  expect(rules.write_only).toEqual(["**/.worktrees/**"]);
  expect(rules.deny).toContain("git merge *");
  expect(Object.keys(rules)).toEqual(expect.arrayContaining(["deny", "ask", "allow"]));
});

test("a null write list means the guard limits no area", () => {
  expect(JSON.parse(guardRules(null)).write_only).toEqual([]);
});

test("guard rules end in a newline and are indented JSON", () => {
  const text = guardRules(null);
  expect(text.endsWith("}\n")).toBe(true);
  expect(text).toContain('\n  "no_write"');
});

test("the guard command checks for bun first and blocks with exit 2 when it is missing", () => {
  const command = guardCommand(".kiro/hooks/alphonse-guard.json");
  expect(command.startsWith("command -v bun >/dev/null 2>&1 || {")).toBe(true);
  expect(command).toContain("bun is not on PATH, blocking this call");
  expect(command).toContain("exit 2");
  expect(command.endsWith("|| exit 2")).toBe(true);
});

test("the guard command points at the kiro guard script and the project's rules file", () => {
  const command = guardCommand(".kiro/hooks/alphonse-guard-code.json");
  expect(command).toContain(join(ROOT, ".kiro/hooks/alphonse-guard.ts"));
  expect(command).toContain(join(ROOT, ".kiro/hooks/alphonse-guard-code.json"));
});

test("the guard command quotes a project path that holds spaces", () => {
  const command = guardCommand("rules with space.json");
  expect(command).toContain(`'${join(ROOT, "rules with space.json")}'`);
});

test("the guard lives in the kiro hooks folder", () => {
  expect(GUARD_DIR).toBe(".kiro/hooks");
});

const libNames = readdirSync(join(BIN, "guard-lib")).filter((name) => name.endsWith(".ts"));

test("guard files copy the guard script and every guard-lib module under the guard folder", () => {
  const [files] = guardFiles();
  expect(files[`${GUARD_DIR}/alphonse-guard.ts`]).toBeDefined();
  expect(files[`${GUARD_DIR}/alphonse-guard.json`]).toBe(guardRules(null));
  for (const name of libNames) {
    expect(files[`${GUARD_DIR}/guard-lib/${name}`]).toBeDefined();
  }
});

test("kiro wires the guard as a preToolUse hook on every tool", () => {
  const [, hooks] = guardFiles();
  expect(hooks).toEqual({
    preToolUse: [{ matcher: "*", command: guardCommand(".kiro/hooks/alphonse-guard.json") }],
  });
});

test("the kiro hooks add the setup and handoff commands at agent spawn next to the guard", () => {
  const hooks: Record<string, unknown[]> = JSON.parse(JSON.stringify(kiroHooks()));
  expect(hooks["preToolUse"]).toHaveLength(1);
  const spawn: { command: string }[] = JSON.parse(JSON.stringify(hooks["agentSpawn"]));
  expect(spawn).toHaveLength(2);
  expect(spawn[0]?.command).toMatch(/tick\.ts'? setup kiro > \/dev\/null$/);
  expect(spawn[1]?.command).toMatch(/job\.ts'? handoff$/);
});

test("the guard blocks what the policy lists as blocked", () => {
  const deny: string[] = JSON.parse(guardRules(null)).deny;
  for (const blocked of BLOCKED) {
    expect(deny).toContain(`${blocked.join(" ")} *`);
  }
  expect(Object.keys(WRITE_AREAS)).toEqual(["planning", "code", "notes"]);
});
