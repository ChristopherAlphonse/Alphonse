import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { job, jobDir, makeRoot, readJob, removeRoot } from "./fixture.ts";

const USAGE = "usage: create <id> <title>";
let root = "";

beforeAll(() => {
  root = makeRoot();
});
afterAll(() => removeRoot(root));

const create = (id: string, ...args: string[]) => job(root, ["create", id, `Title ${id}`, ...args]);

test("a plain create starts a lean build at spec and prints the id", () => {
  const r = create("c-lean");
  expect(r.code).toBe(0);
  expect(r.out.trim()).toBe("c-lean");
  expect(readJob(root, "c-lean")).toMatchObject({ stage: "spec", route: "lean", round: 0 });
});

test("--quick makes a quick build and --full keeps the shape stage with no route", () => {
  expect(create("c-quick", "--quick").code).toBe(0);
  expect(readJob(root, "c-quick")).toMatchObject({ stage: "spec", route: "quick" });
  expect(create("c-full", "--full").code).toBe(0);
  const full = readJob(root, "c-full");
  expect(full.stage).toBe("shape");
  expect(full.route).toBeUndefined();
});

test("a build create cuts the ticket branch from the checkout's branch and records it as the target", () => {
  Bun.spawnSync(["git", "switch", "-q", "-c", "work"], { cwd: root });
  const r = create("c-cut");
  expect(r.out.trim()).toBe("c-cut");
  expect(r.err).toBe("");
  const branches = Bun.spawnSync(["git", "branch", "--list", "feature/C-CUT"], { cwd: root });
  expect(branches.stdout.toString()).toContain("feature/C-CUT");
  expect(readJob(root, "c-cut").target).toBe("work");
});

test("a build create on main records no target, so nothing lands on main", () => {
  Bun.spawnSync(["git", "switch", "-q", "main"], { cwd: root });
  create("c-main");
  expect(readJob(root, "c-main").target).toBeUndefined();
});

test("--prove starts at the prove stage and marks the job", () => {
  expect(create("c-prove", "--prove").code).toBe(0);
  expect(readJob(root, "c-prove")).toMatchObject({ stage: "prove", prove: true });
});

test("--investigate starts a review job at scope with no worktree", () => {
  const r = create("c-inv", "--investigate");
  expect(r.code).toBe(0);
  const made = readJob(root, "c-inv");
  expect(made.stage).toBe("scope");
  expect(made.review.mode).toBe("investigate");
  expect(made.worktree).toBeNull();
});

test("a route flag is refused for a review, prove or investigate job", () => {
  for (const args of [
    ["--review", "main", "HEAD", "--quick"],
    ["--review", "main", "HEAD", "--full"],
    ["--prove", "--quick"],
    ["--investigate", "--full"],
  ]) {
    const r = create("c-bad", ...args);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("--quick and --full are for a build job");
  }
  expect(existsSync(jobDir(root, "c-bad"))).toBe(false);
});

test("a route flag only counts as the last argument", () => {
  const r = create("c-order", "--quick", "--prove");
  expect(r.code).not.toBe(0);
  expect(r.err).toContain(USAGE);
  expect(existsSync(jobDir(root, "c-order"))).toBe(false);
});

test("unknown options, a lone --review, --repo without a directory and extra words print the usage", () => {
  for (const args of [["--bogus"], ["--review", "main"], ["--repo"], ["--prove", "x"], ["x"]]) {
    const r = create("c-usage", ...args);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(USAGE);
  }
  expect(existsSync(jobDir(root, "c-usage"))).toBe(false);
});

test("--repo takes a directory that must be a git repo", () => {
  const r = create("c-repo", "--repo", join(root, "not-there"));
  expect(r.code).not.toBe(0);
  expect(existsSync(jobDir(root, "c-repo"))).toBe(false);
});

test("--repo with a real repo records its path and accepts a route flag after it", () => {
  const r = create("c-repo-ok", "--repo", root, "--quick");
  expect(r.code).toBe(0);
  expect(readJob(root, "c-repo-ok")).toMatchObject({ repo: root, route: "quick" });
});

test("an existing id is refused and its job is left alone", () => {
  const before = readJob(root, "c-lean");
  const r = job(root, ["create", "c-lean", "Other title"]);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("c-lean exists");
  expect(readJob(root, "c-lean")).toEqual(before);
});

test("create writes start and create entries to the audit log", () => {
  const text = readFileSync(join(root, ".planning", "alphonse", "audit.log"), "utf8");
  expect(text).toContain('"action": "create"');
  expect(text).toContain('"action": "create-prove"');
  expect(text).toContain('"action": "start"');
});
