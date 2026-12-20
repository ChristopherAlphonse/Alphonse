import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { summary } from "../status.ts";

const status = join(import.meta.dir, "..", "status.ts");
const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "bin-status-")));
afterAll(() => rmSync(sandbox, { recursive: true, force: true }));

function project(name: string, jobs: Record<string, string>) {
  const root = join(sandbox, name);
  const state = join(root, ".planning", "alphonse");
  mkdirSync(join(state, "jobs"), { recursive: true });
  for (const [id, text] of Object.entries(jobs)) {
    mkdirSync(join(state, "jobs", id));
    writeFileSync(join(state, "jobs", id, "job.json"), text);
  }
  return root;
}

const cli = (args: string[], env: Record<string, string> = {}) => {
  const result = Bun.spawnSync(["bun", status, ...args], {
    env: { ...process.env, ALPHONSE_ROOT: "", ...env },
  });
  return { code: result.exitCode, out: result.stdout.toString().trim() };
};

test("summary: a job with no id shows ? and zero or missing progress is left out", () => {
  expect(summary([{ stage: "build", progress: [2, 0] }])).toBe("alphonse: ? build");
  expect(summary([{ id: "a", stage: "build", progress: "x" }])).toBe("alphonse: a build");
});

test("summary: round 0 is hidden, the first two active jobs are listed, the rest counted", () => {
  const jobs = ["a", "b", "c", "d", "e"].map((id) => ({ id, stage: "build", round: 0 }));
  expect(summary(jobs)).toBe("alphonse: a build | b build | +3 more");
});

test("summary: needs-human and ready jobs are counted, not listed", () => {
  const jobs = [
    { id: "a", stage: "needs-human" },
    { id: "b", stage: "needs-human" },
    { id: "c", stage: "ready" },
  ];
  expect(summary(jobs)).toBe("alphonse: 2 need you | 1 ready");
});

test("summary: only rejected jobs read as idle", () => {
  expect(summary([{ id: "a", stage: "rejected" }])).toBe("alphonse: idle");
});

test("--root prints the job summary, reading jobs in folder order", () => {
  const root = project("order", {
    b: JSON.stringify({ id: "second", stage: "build" }),
    a: JSON.stringify({ id: "first", stage: "spec", round: 1, progress: [1, 4] }),
  });
  expect(cli(["--root", root]).out).toBe("alphonse: first spec r1 1/4 | second build");
});

test("--root finds the project from a nested folder", () => {
  const root = project("nested", { a: JSON.stringify({ id: "x", stage: "ready" }) });
  const deep = join(root, "src", "deep");
  mkdirSync(deep, { recursive: true });
  expect(cli(["--root", deep]).out).toBe("alphonse: 1 ready");
});

test("a job file that is broken, has no stage, or has a non-string stage is skipped", () => {
  const root = project("skips", {
    a: "{nope",
    b: JSON.stringify({ id: "b" }),
    c: JSON.stringify({ id: "c", stage: 3 }),
    d: JSON.stringify({ id: "d", stage: "build" }),
  });
  expect(cli(["--root", root]).out).toBe("alphonse: d build");
});

test("a project with no jobs folder content reads as idle", () => {
  expect(cli(["--root", project("empty", {})]).out).toBe("alphonse: idle");
});

test("a folder outside any alphonse project prints nothing and exits 0", () => {
  const outside = join(sandbox, "plain");
  mkdirSync(outside);
  expect(cli(["--root", outside])).toEqual({ code: 0, out: "" });
});

test("a missing --root folder prints nothing and exits 0", () => {
  expect(cli(["--root", join(sandbox, "gone")])).toEqual({ code: 0, out: "" });
});

test("ALPHONSE_ROOT is the start folder when no flag is given", () => {
  const root = project("env", { a: JSON.stringify({ id: "e", stage: "ready" }) });
  expect(cli([], { ALPHONSE_ROOT: root }).out).toBe("alphonse: 1 ready");
});
