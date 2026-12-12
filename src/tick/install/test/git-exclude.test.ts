import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { inRoot, makeRoot, removeRoot, src } from "../../test/fixture.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

function exclude(root: string, rels: string[]): void {
  const run = inRoot(
    root,
    `import { excludeFromGit } from ${src("tick/install/git-exclude.ts")};
     excludeFromGit(${JSON.stringify(rels)});`,
  );
  expect(run.code).toBe(0);
}

const newRepo = () => {
  const root = makeRoot({ git: true });
  roots.push(root);
  return root;
};
const excludeFile = (root: string) => join(root, ".git", "info", "exclude");
const lines = (root: string) => readFileSync(excludeFile(root), "utf8").split("\n");

test("each path is added to .git/info/exclude as a root-anchored pattern", () => {
  const root = newRepo();
  exclude(root, [".claude/settings.local.json", ".planning/"]);
  expect(lines(root)).toContain("/.claude/settings.local.json");
  expect(lines(root)).toContain("/.planning");
});

test("running it again adds nothing", () => {
  const root = newRepo();
  exclude(root, ["a.txt"]);
  const once = readFileSync(excludeFile(root), "utf8");
  exclude(root, ["a.txt"]);
  expect(readFileSync(excludeFile(root), "utf8")).toBe(once);
});

test("existing lines stay, and the file ends with one newline", () => {
  const root = newRepo();
  mkdirSync(join(root, ".git", "info"), { recursive: true });
  writeFileSync(excludeFile(root), "# mine\n*.log");
  exclude(root, ["a.txt"]);
  expect(readFileSync(excludeFile(root), "utf8")).toBe("# mine\n*.log\n/a.txt\n");
});

test("a project below the repo top is excluded by its path from the top", () => {
  const root = newRepo();
  const sub = join(root, "apps", "web");
  mkdirSync(sub, { recursive: true });
  exclude(sub, [".claude/hooks/x.ts"]);
  expect(lines(root)).toContain("/apps/web/.claude/hooks/x.ts");
});

test("outside a git repo it does nothing and does not fail", () => {
  const root = makeRoot();
  roots.push(root);
  exclude(root, ["a.txt"]);
  expect(existsSync(join(root, ".git"))).toBe(false);
});
