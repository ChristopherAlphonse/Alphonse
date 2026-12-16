import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { landOnTarget, switchToJobBranch, targetBranch } from "../repo/repo.ts";

const repo = realpathSync(mkdtempSync(join(tmpdir(), "alphonse-land-")));
afterAll(() => rmSync(repo, { recursive: true, force: true }));

const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: repo });
const head = (name: string) => git("rev-parse", name).stdout.toString().trim();
const commit = (file: string) => {
  writeFileSync(join(repo, file), file);
  git("add", "-A");
  git("commit", "-qm", file);
};
const land = (target?: string) => landOnTarget(repo, "feature/L-1", target);

beforeEach(() => {
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@e.invalid");
  git("config", "user.name", "T");
  git("checkout", "-q", "-B", "main");
  git("branch", "-D", "work", "feature/L-1");
  commit("a");
  git("branch", "work");
  git("checkout", "-q", "work");
  git("branch", "feature/L-1");
});

test("the target is the checkout's branch, never main, master or a detached head", () => {
  expect(targetBranch(repo)).toBe("work");
  git("checkout", "-q", "main");
  expect(targetBranch(repo)).toBeNull();
  git("checkout", "-q", "--detach");
  expect(targetBranch(repo)).toBeNull();
});

test("a checked-out target is fast-forwarded to the job branch", () => {
  git("checkout", "-q", "feature/L-1");
  commit("b");
  git("checkout", "-q", "work");
  expect(land("work")).toBeNull();
  expect(head("work")).toBe(head("feature/L-1"));
});

test("a target that is not checked out is moved without touching the checkout", () => {
  git("checkout", "-q", "main");
  git("checkout", "-q", "feature/L-1");
  commit("b");
  git("checkout", "-q", "main");
  expect(land("work")).toBeNull();
  expect(head("work")).toBe(head("feature/L-1"));
});

test("a target that moved on is left alone and the reason is returned", () => {
  git("checkout", "-q", "feature/L-1");
  commit("b");
  git("checkout", "-q", "work");
  commit("c");
  const before = head("work");
  expect(land("work")).toContain("has moved on");
  expect(head("work")).toBe(before);
});

test("a dirty checked-out target is left alone", () => {
  git("checkout", "-q", "feature/L-1");
  commit("b");
  git("checkout", "-q", "work");
  writeFileSync(join(repo, "a"), "dirty");
  const before = head("work");
  expect(land("work")).toContain("uncommitted");
  expect(head("work")).toBe(before);
});

test("a job with no target lands nothing", () => {
  expect(land()).toBeNull();
});

const currentBranch = () => git("symbolic-ref", "--short", "HEAD").stdout.toString().trim();

test("a checkout on main is switched to the job branch", () => {
  git("checkout", "-q", "main");
  expect(switchToJobBranch(repo, "feature/L-1")).toBeNull();
  expect(currentBranch()).toBe("feature/L-1");
});

test("a checkout with a target branch is not switched", () => {
  expect(switchToJobBranch(repo, "feature/L-1", "work")).toBeNull();
  expect(currentBranch()).toBe("work");
});

test("a dirty checkout on main stays put and the reason names the command", () => {
  git("checkout", "-q", "main");
  writeFileSync(join(repo, "a"), "dirty");
  expect(switchToJobBranch(repo, "feature/L-1")).toContain("git switch feature/L-1");
  expect(currentBranch()).toBe("main");
});

test("a missing job branch is left alone", () => {
  git("checkout", "-q", "main");
  expect(switchToJobBranch(repo, "feature/NOPE-1")).toBeNull();
  expect(currentBranch()).toBe("main");
});
