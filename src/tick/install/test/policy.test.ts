import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { GENERATED_NOTICE, noticeBlock } from "../../files/shared.ts";
import { makeRoot, removeRoot, tick } from "../../test/fixture.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});
const project = (harness = "claude") => {
  const root = makeRoot({ harness, git: true });
  roots.push(root);
  return root;
};
const put = (root: string, rel: string, text: string) => {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
};
const read = (root: string, rel: string) => readFileSync(join(root, rel), "utf8");
const installed = (root: string, harness = "claude") => {
  const run = tick(root, ["install", harness]);
  expect(run.code).toBe(0);
  return run;
};

test("install writes the claude settings, guard, status script and every stage agent", () => {
  const root = project();
  const run = installed(root);
  for (const rel of [
    ".claude/settings.local.json",
    ".claude/hooks/alphonse-guard.ts",
    ".claude/hooks/alphonse-guard.json",
    ".claude/hooks/alphonse-status.ts",
    ".claude/hooks/guard-lib/rules.ts",
    ".claude/agents/alphonse-build.md",
    ".claude/agents/alphonse-prove.md",
  ]) {
    expect(existsSync(join(root, rel)), rel).toBe(true);
  }
  expect(run.out).toContain("installed .claude/agents/alphonse-build.md");
});

test("install on an up-to-date project prints nothing", () => {
  const root = project();
  installed(root);
  expect(tick(root, ["install", "claude"]).out).toBe("");
});

test("install keeps generated files out of git through .git/info/exclude", () => {
  const root = project();
  installed(root);
  const lines = read(root, ".git/info/exclude").split("\n");
  for (const line of [
    "/.claude/settings.local.json",
    "/.claude/agents/alphonse-build.md",
    "/.claude/hooks/alphonse-guard.ts",
    "/.planning",
    "/.worktrees",
  ]) {
    expect(lines).toContain(line);
  }
});

test("install overwrites a stale generated file without a backup", () => {
  const root = project();
  installed(root);
  const agent = ".claude/agents/alphonse-build.md";
  put(root, agent, `${read(root, agent)}\nhand edit\n`);
  expect(tick(root, ["install", "claude"]).out).toContain(`installed ${agent}`);
  expect(read(root, agent)).not.toContain("hand edit");
  expect(existsSync(join(root, `${agent}.alphonse-backup`))).toBe(false);
});

const SHARED_GUARD_FILES: [string, string][] = [
  ["claude", ".claude/hooks/guard-lib/rules.ts"],
  ["opencode", ".opencode/guard/guard-lib/rules.ts"],
  ["kiro", ".kiro/hooks/guard-lib/rules.ts"],
];

test.each(SHARED_GUARD_FILES)(
  "%s: a file that differs only by the older `//` notice is replaced without a backup, an edited one is not",
  (harness, rel) => {
    const root = project(harness);
    installed(root, harness);
    const fresh = read(root, rel);
    const older = fresh.replace(noticeBlock(), `// ${GENERATED_NOTICE}\n`);
    expect(older).not.toBe(fresh);
    put(root, rel, older);
    expect(installed(root, harness).out).not.toContain("backed up");
    expect(read(root, rel)).toBe(fresh);
    put(root, rel, `${older}// my own line\n`);
    expect(installed(root, harness).out).toContain(`backed up ${rel}`);
  },
);

test("a file of ours that the user wrote by hand is backed up before it is replaced", () => {
  const root = project();
  const agent = ".claude/agents/alphonse-build.md";
  put(root, agent, "---\ndescription: my own build agent\n---\n\nmine\n");
  const run = installed(root);
  expect(run.out).toContain(`backed up ${agent} as alphonse-build.md.alphonse-backup`);
  expect(read(root, `${agent}.alphonse-backup`)).toContain("my own build agent");
  expect(read(root, agent)).toContain("alphonse-gen v");
  expect(read(root, ".git/info/exclude")).toContain(`/${agent}.alphonse-backup`);
});

test("an older alphonse's guard is replaced without a backup, a guard of the user's is backed up", () => {
  const rel = ".claude/hooks/alphonse-guard.ts";
  const old = project();
  put(old, rel, "// the alphonse policy, old version\n");
  expect(installed(old).out).not.toContain("backed up");
  expect(existsSync(join(old, `${rel}.alphonse-backup`))).toBe(false);
  const theirs = project();
  put(theirs, rel, "// somebody else's hook\n");
  expect(installed(theirs).out).toContain(`backed up ${rel}`);
});

test("install removes the Python guard an older install left, and only when it is ours", () => {
  const root = project();
  put(root, ".claude/hooks/alphonse-guard.py", "# the alphonse policy\n");
  put(root, ".claude/hooks/alphonse-status.py", "# written by the user\n");
  const run = installed(root);
  expect(run.out).toContain("removed .claude/hooks/alphonse-guard.py");
  expect(existsSync(join(root, ".claude/hooks/alphonse-guard.py"))).toBe(false);
  expect(existsSync(join(root, ".claude/hooks/alphonse-status.py"))).toBe(true);
});

test("install removes a stamped stage agent that no stage uses, and keeps the user's own agents", () => {
  const root = project();
  installed(root);
  const stamped = read(root, ".claude/agents/alphonse-build.md").replace(
    "name: alphonse-build",
    "name: alphonse-gone",
  );
  put(root, ".claude/agents/alphonse-gone.md", stamped);
  put(root, ".claude/agents/alphonse-mine.md", "---\ndescription: mine\n---\n");
  put(root, ".claude/agents/reviewer.md", "---\ndescription: reviewer\n---\n");
  const run = tick(root, ["install", "claude"]);
  expect(run.out).toContain("removed .claude/agents/alphonse-gone.md");
  expect(existsSync(join(root, ".claude/agents/alphonse-gone.md"))).toBe(false);
  expect(existsSync(join(root, ".claude/agents/alphonse-mine.md"))).toBe(true);
  expect(existsSync(join(root, ".claude/agents/reviewer.md"))).toBe(true);
});

test("install writes the opencode and kiro files for those harnesses", () => {
  const opencode = project("opencode");
  installed(opencode, "opencode");
  expect(existsSync(join(opencode, "opencode.jsonc"))).toBe(true);
  expect(existsSync(join(opencode, ".opencode/plugins/alphonse-guard.js"))).toBe(true);
  const kiro = project("kiro");
  installed(kiro, "kiro");
  expect(JSON.parse(read(kiro, ".kiro/agents/alphonse.json")).name).toBe("alphonse");
  expect(existsSync(join(kiro, ".kiro/agents/alphonse-build.json"))).toBe(true);
  expect(existsSync(join(kiro, ".claude"))).toBe(false);
});

test("install takes its harness from config.json and refuses a different one", () => {
  const root = project("claude");
  const run = tick(root, ["install", "kiro"]);
  expect(run.code).toBe(2);
  expect(run.err).toContain("config.json says harness 'claude', not 'kiro'");
  expect(existsSync(join(root, ".kiro"))).toBe(false);
  expect(tick(root, ["install"]).code).toBe(0);
});

test("check fails before install, naming what is missing, and passes after", () => {
  const root = project();
  const before = tick(root, ["check"]);
  expect(before.code).toBe(2);
  expect(before.err).toContain("claude policy does not cover");
  expect(before.err).toContain("Run `tick install claude`");
  installed(root);
  const after = tick(root, ["check"]);
  expect(after.code).toBe(0);
  expect(after.out.trim()).toBe("claude: policy ok");
});

test("check notices a generated file that was edited, and an orphaned stage agent", () => {
  const root = project();
  installed(root);
  const agent = ".claude/agents/alphonse-build.md";
  put(root, agent, `${read(root, agent)}edit\n`);
  expect(tick(root, ["check"]).err).toContain(`${agent} is missing or differs`);
  installed(root);
  put(root, ".claude/agents/alphonse-gone.md", read(root, agent));
  expect(tick(root, ["check"]).err).toContain(
    "alphonse-gone.md is a generated stage agent that no stage uses",
  );
});

test("print shows every file under a `# path` header and writes nothing", () => {
  const root = project();
  const run = tick(root, ["print"]);
  expect(run.code).toBe(0);
  expect(run.out).toContain("# .claude/settings.local.json\n{");
  expect(run.out).toContain("# .claude/agents/alphonse-build.md\n---\n");
  expect(existsSync(join(root, ".claude"))).toBe(false);
});

test("list prints the blocked commands one per line", () => {
  const root = project();
  const lines = tick(root, ["list"]).out.trim().split("\n");
  expect(lines[0]).toBe("git merge");
  expect(lines.at(-1)).toBe("zsh -c");
});
