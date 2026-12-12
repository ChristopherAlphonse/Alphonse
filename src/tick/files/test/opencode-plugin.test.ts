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

type Event = Record<string, unknown>;
type Hook = (event: Event) => unknown;
type Setup = { setup(ctx: object): Promise<void> };
type Prompt = { type: string; text: string }[];

/** Loads a generated plugin for a guard script and a job script, and returns what it registers. */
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
  const record = {
    hook: (event: string, fn: Hook) => {
      hooks.set(event, fn);
      return Promise.resolve();
    },
  };
  await mod.default.setup({ location: { directory: dir }, tool: record, session: record });
  const hookOf = (event: string): Hook => {
    const fn = hooks.get(event);
    if (!fn) {
      throw new Error(`the plugin registered no ${event} hook`);
    }
    return fn;
  };
  const runBefore = (tool: string, input?: object) => hookOf("execute.before")({ tool, input });
  const promptFor = (event: string): Prompt => {
    const system: Prompt = [];
    hookOf(event)({ system });
    return system;
  };
  return { runBefore, promptFor, hooks };
}

const OK_JOB = 'console.log("OPEN JOBS: x-1");';

test("a guard that exits 0 lets the tool call through, and receives the call on stdin", async () => {
  const { runBefore } = await load(
    "allow",
    'const call = JSON.parse(await Bun.stdin.text()); if (call.tool_name !== "bash" || call.tool_input.command !== "ls") process.exit(1);',
    OK_JOB,
  );
  expect(() => runBefore("bash", { command: "ls" })).not.toThrow();
  expect(() => runBefore("bash", { command: "rm" })).toThrow();
});

test("a guard that exits non-zero blocks the call with its own message", async () => {
  const { runBefore } = await load(
    "deny",
    'console.error("no git merge"); process.exit(2);',
    OK_JOB,
  );
  expect(() => runBefore("bash")).toThrow("no git merge");
});

test("a guard that prints nothing still blocks, with the fail-closed message", async () => {
  const { runBefore } = await load("silent", "process.exit(1);", OK_JOB);
  expect(() => runBefore("bash")).toThrow("blocked by the alphonse policy");
});

test("the open jobs go into the system prompt once at session start and again on compaction", async () => {
  const { promptFor } = await load(
    "handoff",
    "",
    'console.log("OPEN JOBS: " + Date.now() + Math.random());',
  );
  const first = promptFor("context");
  expect(first).toHaveLength(1);
  expect(first[0]?.text).toContain("OPEN JOBS:");
  const compaction = promptFor("compaction");
  expect(compaction).toHaveLength(1);
  expect(promptFor("context")[0]?.text).toBe(first[0]?.text); // fixed for the session, so the prompt prefix stays cacheable
  expect(compaction[0]?.text).not.toBe(first[0]?.text);
});

test("a handoff command that fails adds nothing and never blocks", async () => {
  const { promptFor } = await load("nohand", "", "process.exit(1);");
  expect(promptFor("context")).toEqual([]);
  expect(promptFor("compaction")).toEqual([]);
});
