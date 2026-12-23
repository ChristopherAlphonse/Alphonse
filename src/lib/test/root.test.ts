import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { owningProject } from "../root.ts";

let base = "";
beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), "alphonse-root-")));
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

function folder(...parts: string[]): string {
  const path = join(base, ...parts);
  mkdirSync(path, { recursive: true });
  return path;
}

const project = (...parts: string[]): string => {
  folder(...parts, ".planning", "alphonse", "jobs");
  return join(base, ...parts);
};

test("a job's worktree, and any folder in it, belongs to the project that owns the job", () => {
  const owner = project("app");
  expect(owningProject(folder("app", ".worktrees", "job-1"))).toBe(owner);
  expect(owningProject(folder("app", ".worktrees", "job-1", "src", "deep"))).toBe(owner);
});

test("a worktree that gained its own .planning still belongs to the owning project", () => {
  const owner = project("app");
  expect(owningProject(project("app", ".worktrees", "job-1"))).toBe(owner);
});

test("a symlink into a worktree resolves to the owning project", () => {
  const owner = project("app");
  const link = join(base, "link");
  symlinkSync(folder("app", ".worktrees", "job-1"), link);
  expect(owningProject(link)).toBe(owner);
});

test("the project itself and its plain subfolders are their own root", () => {
  const owner = project("app");
  expect(owningProject(owner)).toBe(owner);
  const plain = folder("app", "src");
  expect(owningProject(plain)).toBe(plain);
});

test("a .worktrees folder that no Alphonse project owns changes nothing", () => {
  const stray = folder("other", ".worktrees", "job-1");
  expect(owningProject(stray)).toBe(stray);
});
