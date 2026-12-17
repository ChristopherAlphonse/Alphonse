import { afterAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeRoot, removeRoot, tick } from "../../test/fixture.ts";

const root = makeRoot({ harness: "kiro", git: true });
afterAll(() => removeRoot(root));
const EXIT_BLOCKED = 2;

function installedGuard(): string {
  expect(tick(root, ["install", "kiro"]).code).toBe(0);
  const agent = JSON.parse(readFileSync(join(root, ".kiro", "agents", "alphonse.json"), "utf8"));
  return agent.hooks.preToolUse[0].command;
}

const callGuard = (command: string, tool: string, input: Record<string, unknown>) =>
  Bun.spawnSync(["sh", "-c", command], {
    cwd: root,
    stdin: new TextEncoder().encode(
      JSON.stringify({ tool_name: tool, tool_input: input, cwd: root }),
    ),
  });

test("the installed kiro guard blocks force pushes, hook bypasses and protected writes, and lets a plain command through", () => {
  const command = installedGuard();
  const shell = (line: string) => callGuard(command, "execute_bash", { command: line }).exitCode;
  expect(shell("git push --force origin main")).toBe(EXIT_BLOCKED);
  expect(shell("git commit --no-verify -m x")).toBe(EXIT_BLOCKED);
  expect(shell("git status")).toBe(0);
  const write = callGuard(command, "fs_write", {
    path: join(root, ".planning", "alphonse", "config.json"),
    text: "x",
  });
  expect(write.exitCode).toBe(EXIT_BLOCKED);
});
