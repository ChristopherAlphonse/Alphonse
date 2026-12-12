import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gauge, summary } from "../status.ts";

const status = join(import.meta.dir, "..", "status.ts");
const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "bin-status-")));
afterAll(() => rmSync(sandbox, { recursive: true, force: true }));

function project(name: string, jobs: Record<string, string>, config?: object) {
  const root = join(sandbox, name);
  const state = join(root, ".planning", "alphonse");
  mkdirSync(join(state, "jobs"), { recursive: true });
  for (const [id, text] of Object.entries(jobs)) {
    mkdirSync(join(state, "jobs", id));
    writeFileSync(join(state, "jobs", id, "job.json"), text);
  }
  if (config) {
    writeFileSync(join(state, "config.json"), JSON.stringify(config));
  }
  return root;
}

const cli = (args: string[], stdin = "", env: Record<string, string> = {}) => {
  const result = Bun.spawnSync(["bun", status, ...args], {
    stdin: new TextEncoder().encode(stdin),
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

test("gauge: rounds to a whole percent and ignores a non-positive or non-number setting", () => {
  expect(gauge(1_000, {})).toBe("ctx 1%");
  expect(gauge(100_000, { compact_window: 0, compact_at: -1 })).toBe(
    "ctx 50% - /clear to restart; open jobs reload from the handoff",
  );
  expect(gauge(100_000, { compact_window: "big" })).toContain("ctx 50%");
});

test("gauge: the nudge starts at the rounded percent equal to compact_at", () => {
  expect(gauge(99_000, { compact_at: 50 })).toContain("ctx 50% - /clear");
  expect(gauge(98_000, { compact_at: 50 })).toBe("ctx 49%");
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
  expect(cli([], "", { ALPHONSE_ROOT: root }).out).toBe("alphonse: 1 ready");
});

test("--claude reads the folder from workspace.current_dir before cwd", () => {
  const root = project("claude-dir", { a: JSON.stringify({ id: "w", stage: "ready" }) });
  const other = join(sandbox, "plain");
  const input = JSON.stringify({ workspace: { current_dir: root }, cwd: other });
  expect(cli(["--claude"], input).out).toBe("alphonse: 1 ready");
});

test("--claude with empty stdin falls back to ALPHONSE_ROOT", () => {
  const root = project("claude-env", { a: JSON.stringify({ id: "f", stage: "ready" }) });
  expect(cli(["--claude"], "", { ALPHONSE_ROOT: root }).out).toBe("alphonse: 1 ready");
});

test("--claude with unreadable stdin prints nothing and exits 0", () => {
  expect(cli(["--claude"], "not json")).toEqual({ code: 0, out: "" });
});

test("--claude adds the context gauge, using the project's config.json", () => {
  const root = project("gauge", {}, { compact_window: 100_000, compact_at: 90 });
  const transcript = join(root, "t.jsonl");
  const line = (usage: object) => JSON.stringify({ message: { usage } });
  writeFileSync(
    transcript,
    `${line({ input_tokens: 1 })}\n${line({ input_tokens: 10_000, cache_creation_input_tokens: 20_000 })}\n`,
  );
  const input = JSON.stringify({ cwd: root, transcript_path: transcript });
  expect(cli(["--claude"], input).out).toBe("alphonse: idle | ctx 30%");
});

test("a transcript that cannot be read leaves the job line alone", () => {
  const root = project("no-transcript", {});
  const input = JSON.stringify({ cwd: root, transcript_path: join(root, "missing.jsonl") });
  expect(cli(["--claude"], input).out).toBe("alphonse: idle");
});

test("a broken config.json falls back to the default window", () => {
  const root = project("bad-config", {});
  writeFileSync(join(root, ".planning", "alphonse", "config.json"), "{nope");
  const transcript = join(root, "t.jsonl");
  writeFileSync(transcript, JSON.stringify({ message: { usage: { input_tokens: 40_000 } } }));
  const input = JSON.stringify({ cwd: root, transcript_path: transcript });
  expect(cli(["--claude"], input).out).toBe("alphonse: idle | ctx 20%");
});
