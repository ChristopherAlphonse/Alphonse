import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, inRoot, jobCli, makeRoot, removeRoot, src } from "../../test/fixture.ts";

const OPEN_JOBS = ["acme-1", "acme-2"];
const PERSON = "";
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    removeRoot(dir);
  }
});

type Project = { root: string; home: string; handoff: string };
type Shown = { texts: string[]; home: string; handoff: string };

function project(harness: string): Project {
  const root = makeRoot({ harness, git: true });
  const home = makeRoot();
  dirs.push(root, home);
  Bun.spawnSync(["git", "commit", "--allow-empty", "-qm", "init"], { cwd: root });
  for (const id of OPEN_JOBS) {
    expect(jobCli(root, ["create", id, `Title of ${id}`, "--quick"]).code).toBe(0);
  }
  const handoff = join(root, ".planning", "alphonse", "handoff.md");
  rmSync(handoff, { force: true });
  mkdirSync(join(home, ".kiro", "skills"), { recursive: true });
  return { root, home, handoff };
}

const SESSION_HOOKS = {
  claude: `JSON.parse(policyFiles("claude")[CLAUDE_SETTINGS]).hooks.SessionStart[0].hooks`,
  kiro: `JSON.parse(policyFiles("kiro")[".kiro/agents/alphonse.json"]).hooks.agentSpawn`,
};

/** Runs the installed session start hooks as the CLI does, and returns what each one prints. */
function startSession(harness: keyof typeof SESSION_HOOKS, stage: string): Shown {
  const { root, home, handoff } = project(harness);
  const run = inRoot(
    root,
    `import { policyFiles } from ${src("tick/files/policy-files.ts")};
     import { CLAUDE_SETTINGS } from ${src("tick/core/env.ts")};
     const hooks = ${SESSION_HOOKS[harness]};
     console.log(JSON.stringify(hooks.map(({ command }) => {
       const ran = Bun.spawnSync(["sh", "-c", command]);
       return ran.stdout.toString() + ran.stderr.toString();
     })));`,
    { HOME: home, CLAUDE_PROJECT_DIR: root, ALPHONSE_NO_SHELL_ALIAS: "1", ALPHONSE_STAGE: stage },
  );
  return { texts: answer(run), home, handoff };
}

/** Loads the generated OpenCode plugin and returns what it adds to the context and to a compaction. */
function startOpencode(stage: string): Shown {
  const { root, home, handoff } = project("opencode");
  const plugin = join(home, "plugin.js");
  const run = inRoot(
    root,
    `import { policyFiles } from ${src("tick/files/policy-files.ts")};
     await Bun.write(${JSON.stringify(plugin)}, policyFiles("opencode")[".opencode/plugins/alphonse-guard.js"]);
     const { default: generated } = await import(${JSON.stringify(plugin)});
     const hooks = {};
     const record = { hook: async (event, fn) => { hooks[event] = fn; } };
     await generated.setup({ location: { directory: ${JSON.stringify(root)} }, tool: record, session: record });
     console.log(JSON.stringify(["context", "compaction"].map((event) => {
       const system = [];
       hooks[event]({ system });
       return system.map(({ text }) => text).join("");
     })));`,
    { ALPHONSE_STAGE: stage },
  );
  return { texts: answer(run), home, handoff };
}

test.each(["claude", "kiro"] as const)(
  "a person's %s session gets the open jobs and the skill links",
  (harness) => {
    const { texts, home, handoff } = startSession(harness, PERSON);
    const [setup = "", jobs = ""] = texts;
    expect(setup).toBe("");
    for (const id of OPEN_JOBS) {
      expect(jobs).toContain(id);
    }
    expect(readFileSync(handoff, "utf8")).toBe(jobs);
    expect(readlinkSync(join(home, ".kiro", "skills", "alphonse"))).toBe(
      join(import.meta.dir, "..", "..", "..", ".."),
    );
  },
);

test.each([
  { harness: "claude", stage: "spec" },
  { harness: "claude", stage: "probe" },
  { harness: "kiro", stage: "spec" },
  { harness: "kiro", stage: "probe" },
] as const)(
  "the $harness session start hooks print and write nothing in a $stage pass",
  ({ harness, stage }) => {
    const { texts, home, handoff } = startSession(harness, stage);
    expect(texts).toEqual(["", ""]);
    expect(existsSync(handoff)).toBe(false);
    expect(existsSync(join(home, ".kiro", "skills", "alphonse"))).toBe(false);
  },
);

test("an opencode session gets the open jobs, and a stage pass gets none at start or compaction", () => {
  const person = startOpencode(PERSON);
  for (const text of person.texts) {
    expect(OPEN_JOBS.every((id) => text.includes(id))).toBe(true);
  }
  const pass = startOpencode("spec");
  expect(pass.texts).toEqual(["", ""]);
  expect(existsSync(pass.handoff)).toBe(false);
});

test("an earlier handoff.md is left as it was by a stage pass", () => {
  const { root, handoff } = project("claude");
  writeFileSync(handoff, "earlier");
  const run = inRoot(
    root,
    `import { cmdHandoff } from ${src("job/commands/handoff.ts")}; cmdHandoff();`,
    { ALPHONSE_STAGE: "build" },
  );
  expect(run).toEqual({ code: 0, out: "", err: "" });
  expect(readFileSync(handoff, "utf8")).toBe("earlier");
});
