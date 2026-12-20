import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { makeRoot, removeRoot, tick } from "../../test/fixture.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});
const project = (harness = "kiro") => {
  const root = makeRoot({ harness, git: true });
  roots.push(root);
  return root;
};
const put = (root: string, rel: string, text: string) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
};
const read = (root: string, rel: string) => readFileSync(join(root, rel), "utf8");
const installed = (root: string) => {
  const run = tick(root, ["install", "kiro"]);
  expect(run.code).toBe(0);
  return run;
};
const BUILD_AGENT = ".kiro/agents/alphonse-build.json";

test("install writes the kiro orchestrator agent, the guard and every stage agent", () => {
  const root = project();
  const run = installed(root);
  for (const rel of [
    ".kiro/agents/alphonse.json",
    ".kiro/hooks/alphonse-guard.ts",
    ".kiro/hooks/alphonse-guard.json",
    ".kiro/hooks/alphonse-guard-code.json",
    ".kiro/hooks/guard-lib/rules.ts",
    BUILD_AGENT,
    ".kiro/agents/alphonse-prove.json",
  ]) {
    expect(existsSync(join(root, rel)), rel).toBe(true);
  }
  expect(JSON.parse(read(root, ".kiro/agents/alphonse.json")).name).toBe("alphonse");
  expect(run.out).toContain(`installed ${BUILD_AGENT}`);
  expect(existsSync(join(root, ".claude"))).toBe(false);
  expect(existsSync(join(root, "opencode.jsonc"))).toBe(false);
});

test("install on an up-to-date project prints nothing", () => {
  const root = project();
  installed(root);
  expect(tick(root, ["install", "kiro"]).out).toBe("");
});

test("install keeps generated files out of git through .git/info/exclude", () => {
  const root = project();
  installed(root);
  const lines = read(root, ".git/info/exclude").split("\n");
  for (const line of [
    "/.kiro/agents/alphonse.json",
    `/${BUILD_AGENT}`,
    "/.kiro/hooks/alphonse-guard.ts",
    "/.planning",
    "/.worktrees",
  ]) {
    expect(lines).toContain(line);
  }
});

test("install overwrites a stale generated file without a backup", () => {
  const root = project();
  installed(root);
  const agent = JSON.parse(read(root, BUILD_AGENT));
  put(root, BUILD_AGENT, JSON.stringify({ ...agent, prompt: "hand edit" }));
  expect(tick(root, ["install", "kiro"]).out).toContain(`installed ${BUILD_AGENT}`);
  expect(read(root, BUILD_AGENT)).not.toContain("hand edit");
  expect(existsSync(join(root, `${BUILD_AGENT}.alphonse-backup`))).toBe(false);
});

test("a file of ours that the user wrote by hand is backed up before it is replaced", () => {
  const root = project();
  put(root, BUILD_AGENT, JSON.stringify({ description: "my own build agent" }));
  const run = installed(root);
  expect(run.out).toContain(`backed up ${BUILD_AGENT} as alphonse-build.json.alphonse-backup`);
  expect(read(root, `${BUILD_AGENT}.alphonse-backup`)).toContain("my own build agent");
  expect(read(root, BUILD_AGENT)).toContain("alphonse-gen v");
  expect(read(root, ".git/info/exclude")).toContain(`/${BUILD_AGENT}.alphonse-backup`);
});

test("an older alphonse's guard is replaced without a backup, a guard of the user's is backed up", () => {
  const rel = ".kiro/hooks/alphonse-guard.ts";
  const old = project();
  put(old, rel, "// the alphonse policy, old version\n");
  expect(installed(old).out).not.toContain("backed up");
  expect(existsSync(join(old, `${rel}.alphonse-backup`))).toBe(false);
  const theirs = project();
  put(theirs, rel, "// somebody else's hook\n");
  expect(installed(theirs).out).toContain(`backed up ${rel}`);
});

test("install removes the Python guard an older install left, and only when it is ours", () => {
  const ours = project();
  put(ours, ".kiro/hooks/alphonse-guard.py", "# the alphonse policy\n");
  expect(installed(ours).out).toContain("removed .kiro/hooks/alphonse-guard.py");
  expect(existsSync(join(ours, ".kiro/hooks/alphonse-guard.py"))).toBe(false);
  const theirs = project();
  put(theirs, ".kiro/hooks/alphonse-guard.py", "# written by the user\n");
  installed(theirs);
  expect(existsSync(join(theirs, ".kiro/hooks/alphonse-guard.py"))).toBe(true);
});

test("install removes a stamped stage agent that no stage uses, and keeps the user's own agents", () => {
  const root = project();
  installed(root);
  const stamped = { ...JSON.parse(read(root, BUILD_AGENT)), name: "alphonse-gone" };
  put(root, ".kiro/agents/alphonse-gone.json", JSON.stringify(stamped));
  put(root, ".kiro/agents/alphonse-mine.json", JSON.stringify({ description: "mine" }));
  put(root, ".kiro/agents/reviewer.json", JSON.stringify({ description: "reviewer" }));
  const run = tick(root, ["install", "kiro"]);
  expect(run.out).toContain("removed .kiro/agents/alphonse-gone.json");
  expect(existsSync(join(root, ".kiro/agents/alphonse-gone.json"))).toBe(false);
  expect(existsSync(join(root, ".kiro/agents/alphonse-mine.json"))).toBe(true);
  expect(existsSync(join(root, ".kiro/agents/reviewer.json"))).toBe(true);
});

test("install refuses a config.json that still names a removed harness", () => {
  for (const removed of ["claude", "opencode"]) {
    const root = project(removed);
    const run = tick(root, ["install"]);
    expect(run.code).toBe(2);
    expect(run.err).toContain(`harness in config.json is '${removed}', expected one of kiro`);
    expect(existsSync(join(root, ".kiro"))).toBe(false);
  }
});

test("check fails before install, naming what is missing, and passes after", () => {
  const root = project();
  const before = tick(root, ["check"]);
  expect(before.code).toBe(2);
  expect(before.err).toContain("kiro policy does not cover");
  expect(before.err).toContain("Run `tick install kiro`");
  installed(root);
  const after = tick(root, ["check"]);
  expect(after.code).toBe(0);
  expect(after.out.trim()).toBe("kiro: policy ok");
});

test("check notices a generated file that was edited, and an orphaned stage agent", () => {
  const root = project();
  installed(root);
  put(root, BUILD_AGENT, `${read(root, BUILD_AGENT)} `);
  expect(tick(root, ["check"]).err).toContain(`${BUILD_AGENT} is missing or differs`);
  installed(root);
  put(root, ".kiro/agents/alphonse-gone.json", read(root, BUILD_AGENT));
  expect(tick(root, ["check"]).err).toContain(
    "alphonse-gone.json is a generated stage agent that no stage uses",
  );
});

test("print shows every file under a `# path` header and writes nothing", () => {
  const root = project();
  const run = tick(root, ["print"]);
  expect(run.code).toBe(0);
  expect(run.out).toContain("# .kiro/agents/alphonse.json\n{");
  expect(run.out).toContain(`# ${BUILD_AGENT}\n{`);
  expect(existsSync(join(root, ".kiro"))).toBe(false);
});

test("list prints the blocked commands one per line", () => {
  const root = project();
  const lines = tick(root, ["list"]).out.trim().split("\n");
  expect(lines[0]).toBe("git merge");
  expect(lines.at(-1)).toBe("zsh -c");
});
