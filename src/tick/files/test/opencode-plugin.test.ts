import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { opencodePlugin } from "../opencode-plugin.ts";

const plugin = opencodePlugin('"/p/guard.ts"', '"/p/rules.json"', '"/p/job.ts"');

test("the plugin embeds the guard, rules and job paths it was given, as JS string literals", () => {
  expect(plugin).toContain('const GUARD = "/p/guard.ts";');
  expect(plugin).toContain('const RULES = "/p/rules.json";');
  expect(plugin).toContain('const JOB = "/p/job.ts";');
});

test("a path with quotes and backslashes stays one valid literal", () => {
  const odd = JSON.stringify('/p/"odd"\\dir/guard.ts');
  const text = opencodePlugin(odd, '"r"', '"j"');
  expect(text).toContain(`const GUARD = ${odd};`);
  expect(new Bun.Transpiler({ loader: "js" }).transformSync(text)).toContain("odd");
});

test("the plugin is valid JavaScript with a default export", () => {
  const code = new Bun.Transpiler({ loader: "js" }).transformSync(plugin);
  expect(code).toContain("export default");
});

type Hook = (event: never) => unknown;
type Setup = { setup(ctx: object): Promise<void> };

let dir = "";
let oldPath = "";
beforeAll(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "alphonse-plugin-")));
  oldPath = process.env["PATH"] ?? "";
  process.env["PATH"] = `${dirname(process.execPath)}:${oldPath}`; // the plugin starts `bun` by name
});
afterAll(() => {
  process.env["PATH"] = oldPath;
  rmSync(dir, { recursive: true, force: true });
});

/** Loads a generated plugin for a guard script and a job script, and returns the hooks it registers. */
async function load(name: string, guard: string, job: string) {
  const guardPath = join(dir, `${name}-guard.ts`);
  const jobPath = join(dir, `${name}-job.ts`);
  const pluginPath = join(dir, `${name}-plugin.js`);
  writeFileSync(guardPath, guard);
  writeFileSync(jobPath, job);
  writeFileSync(
    pluginPath,
    opencodePlugin(
      JSON.stringify(guardPath),
      JSON.stringify("rules.json"),
      JSON.stringify(jobPath),
    ),
  );
  const mod: { default: Setup } = await import(pluginPath);
  const hooks = new Map<string, Hook>();
  const record = { hook: async (event: string, fn: Hook) => void hooks.set(event, fn) };
  await mod.default.setup({ location: { directory: dir }, tool: record, session: record });
  return hooks;
}

const OK_JOB = 'console.log("OPEN JOBS: x-1");';

test("a guard that exits 0 lets the tool call through, and receives the call on stdin", async () => {
  const hooks = await load(
    "allow",
    'const call = JSON.parse(await Bun.stdin.text()); if (call.tool_name !== "bash" || call.tool_input.command !== "ls") process.exit(1);',
    OK_JOB,
  );
  const before = hooks.get("execute.before") as Hook;
  expect(() => before({ tool: "bash", input: { command: "ls" } } as never)).not.toThrow();
  expect(() => before({ tool: "bash", input: { command: "rm" } } as never)).toThrow();
});

test("a guard that exits non-zero blocks the call with its own message", async () => {
  const hooks = await load("deny", 'console.error("no git merge"); process.exit(2);', OK_JOB);
  const before = hooks.get("execute.before") as Hook;
  expect(() => before({ tool: "bash", input: {} } as never)).toThrow("no git merge");
});

test("a guard that prints nothing still blocks, with the fail-closed message", async () => {
  const hooks = await load("silent", "process.exit(1);", OK_JOB);
  const before = hooks.get("execute.before") as Hook;
  expect(() => before({ tool: "bash" } as never)).toThrow("blocked by the alphonse policy");
});

test("the open jobs go into the system prompt once at session start and again on compaction", async () => {
  const hooks = await load(
    "handoff",
    "",
    'console.log("OPEN JOBS: " + Date.now() + Math.random());',
  );
  const system: { type: string; text: string }[] = [];
  (hooks.get("context") as Hook)({ system } as never);
  expect(system).toHaveLength(1);
  expect(system[0]?.text).toContain("OPEN JOBS:");
  const compaction: { type: string; text: string }[] = [];
  (hooks.get("compaction") as Hook)({ system: compaction } as never);
  (hooks.get("context") as Hook)({ system } as never);
  expect(compaction).toHaveLength(1);
  expect(system[1]?.text).toBe(system[0]?.text); // fixed for the session, so the prompt prefix stays cacheable
  expect(compaction[0]?.text).not.toBe(system[0]?.text);
});

test("a handoff command that fails adds nothing and never blocks", async () => {
  const hooks = await load("nohand", "", "process.exit(1);");
  const system: unknown[] = [];
  (hooks.get("context") as Hook)({ system } as never);
  (hooks.get("compaction") as Hook)({ system } as never);
  expect(system).toEqual([]);
});
