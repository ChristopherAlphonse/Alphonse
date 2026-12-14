import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha } from "../security.ts";

type Reply = { status: number; base: string | null; text: string };
type Step = { method: string; path: string; body?: unknown };

const SPEC = "# Title\nSTATUS: open\nbody\n";
const EDITED = "# Title\nSTATUS: open\nnew body\n";
const GET = (path: string): Step => ({ method: "GET", path });
const save = (body: object, board = "build"): Step => ({
  method: "POST",
  path: `/api/${board}/save`,
  body,
});

let root = "";
let jobs = "";
let replies: Reply[] = [];

function job(id: string, extra: object = {}): void {
  const dir = join(jobs, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "job.json"),
    JSON.stringify({
      id,
      title: id,
      stage: "spec",
      round: 0,
      round_limit: 3,
      reviewers: [],
      polished: false,
      approvals: {},
      progress: [],
      stack: [],
      branch: null,
      worktree: null,
      commit: null,
      tip: null,
      started: "2024-01-01T00:00:00",
      ended: null,
      note: "",
      repo: null,
      ...extra,
    }),
  );
  writeFileSync(join(dir, "spec.md"), SPEC);
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "board-server-"));
  jobs = join(root, ".planning", "alphonse", "jobs");
  job("job-a");
  job("job-b");
  job("job-c", { stage: "build" });
  job("rev-1", { review: { head_ref: "x", base_ref: "y" } });
  writeFileSync(join(jobs, "job-a", "notes.txt"), "text");
  mkdirSync(join(jobs, "job-a", "dir.md"));

  const steps: Step[] = [
    GET("/api/build/file?job=job-a&name=spec.md"),
    GET("/api/build/file?job=job-a&name=../job-b/spec.md"),
    GET("/api/build/file?job=job-a&name=notes.txt"),
    GET("/api/build/file?job=job-a&name=job.json"),
    GET("/api/build/file?job=job-a&name=missing.md"),
    GET("/api/build/file?job=job-a&name=dir.md"),
    GET("/api/review/file?job=job-a&name=spec.md"),
    GET("/api/build/file?job=rev-1&name=spec.md"),
    GET("/api/review/file?job=rev-1&name=spec.md"),
    save({ id: "job-a", name: "spec.md", text: EDITED, base: sha(SPEC) }),
    save({ id: "job-a", name: "spec.md", text: "again", base: sha(SPEC) }),
    save({ id: "job-a", name: "spec.md", text: "# Title\nSTATUS: done\n", base: sha(EDITED) }),
    save({ id: "job-a", name: "spec.md", text: 5, base: sha(EDITED) }),
    save({ id: "job-a", name: "spec.md", text: "x" }),
    save({ id: "job-a", name: "nope.md", text: "x", base: "x" }),
    save({ id: "job-a", name: "../job-b/spec.md", text: "x", base: sha(SPEC) }),
    save({ id: "rev-1", name: "spec.md", text: "x", base: sha(SPEC) }, "build"),
    save({ id: "", name: "spec.md", text: "x", base: sha(SPEC) }),
    { method: "POST", path: "/api/build/approve", body: { id: "job-c" } },
  ];
  const run = Bun.spawn([process.execPath, join(import.meta.dir, "drive.ts")], {
    cwd: root,
    env: { ...process.env, ALPHONSE_ROOT: root },
    stdin: new TextEncoder().encode(JSON.stringify(steps)),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
  ]);
  expect(await run.exited, err).toBe(0);
  replies = JSON.parse(out);
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

const at = (index: number): Reply => replies[index] ?? { status: 0, base: null, text: "" };
const status = (...indexes: number[]): number[] => indexes.map((index) => at(index).status);

test("a job's .md file is served as text with the hash the editor must send back", () => {
  expect(at(0).status).toBe(200);
  expect(at(0).text).toBe(SPEC);
  expect(at(0).base).toBe(sha(SPEC));
});

test("a job file outside the folder, not .md, missing or a directory is 404", () => {
  expect(status(1, 2, 3, 4, 5)).toEqual([404, 404, 404, 404, 404]);
});

test("a job is only reachable through the board it belongs to", () => {
  expect(status(6, 7)).toEqual([404, 404]);
  expect(at(8).status).toBe(200);
});

test("save writes the new text and returns its hash", () => {
  expect(at(9).status).toBe(200);
  expect(JSON.parse(at(9).text)).toEqual({ base: sha(EDITED) });
  expect(readFileSync(join(jobs, "job-a", "spec.md"), "utf8")).toBe(EDITED);
});

test("save leaves no temp file behind", () => {
  expect(readdirSync(join(jobs, "job-a")).filter((name) => name.startsWith(".edit-"))).toEqual([]);
});

test("save refuses a file changed since the editor loaded it", () => {
  expect(at(10).status).toBe(409);
  expect(JSON.parse(at(10).text)).toEqual({ error: "changed" });
});

test("save refuses an edit that changes a STATUS-style line", () => {
  expect(at(11).status).toBe(422);
  expect(JSON.parse(at(11).text)).toEqual({ error: "guarded" });
  expect(readFileSync(join(jobs, "job-a", "spec.md"), "utf8")).toBe(EDITED);
});

test("a refused action answers 409 and leaves a human line in the audit log", () => {
  expect(at(18).status).toBe(409);
  const lines = readFileSync(join(root, ".planning", "alphonse", "audit.log"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(lines).toContainEqual(
    expect.objectContaining({ actor: "human", action: "refused", job: "job-c" }),
  );
  expect(lines.at(-1).detail).toStartWith("approve: ");
});

test("save answers 400 when text or base is not a string", () => {
  expect(status(12, 13)).toEqual([400, 400]);
});

test("save answers 404 for an unknown file, a path escape, a wrong board or a missing job id", () => {
  expect(status(14, 15, 16, 17)).toEqual([404, 404, 404, 404]);
  expect(readFileSync(join(jobs, "job-b", "spec.md"), "utf8")).toBe(SPEC);
});
