import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DIFF_FILE as CLIENT_DIFF_FILE } from "../../../../dashboard/editor/markup.ts";
import { DIFF_FILE } from "../boards.ts";
import { sha } from "../security.ts";

type Reply = { status: number; base: string | null; text: string };

const GET = (board: string, jid: string) => ({
  method: "GET",
  path: `/api/${board}/file?job=${jid}&name=${DIFF_FILE}`,
});

let root = "";
let replies: Reply[] = [];

function git(cwd: string, ...args: string[]): string {
  const run = Bun.spawnSync(["git", ...args], { cwd });
  expect(run.exitCode, run.stderr.toString()).toBe(0);
  return run.stdout.toString().trim();
}

function job(id: string, extra: object): void {
  const dir = join(root, ".planning", "alphonse", "jobs", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "job.json"),
    JSON.stringify({
      id,
      title: id,
      stage: "build",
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
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "board-diff-"));
  const repo = join(root, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "t@e.invalid");
  git(repo, "config", "user.name", "T");
  writeFileSync(join(repo, "a.ts"), "export const a = 1;\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "feat: start");
  const base = git(repo, "rev-parse", "HEAD");
  writeFileSync(join(repo, "a.ts"), "export const a = 2;\n");
  git(repo, "commit", "-q", "-am", "feat: bump");
  const head = git(repo, "rev-parse", "HEAD");
  writeFileSync(join(repo, "a.ts"), "export const a = 3;\n");
  writeFileSync(join(repo, "fresh.ts"), "export const fresh = true;\n");

  job("build-1", { worktree: repo, base_commit: base });
  job("build-2", {});
  job("rev-1", { repo, review: { base, head, base_ref: "main~1", head_ref: "main" } });
  job("inv-1", { repo, review: { base, head, base_ref: "x", head_ref: "y", mode: "investigate" } });

  const steps = [
    GET("build", "build-1"),
    GET("build", "build-2"),
    GET("review", "rev-1"),
    GET("review", "inv-1"),
    GET("build", "rev-1"),
    {
      method: "POST",
      path: "/api/build/save",
      body: { id: "build-1", name: DIFF_FILE, text: "x", base: "x" },
    },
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

test("a build job's diff is its worktree against its base, untracked files included", () => {
  const reply = at(0);
  expect(reply.status).toBe(200);
  expect(reply.text).toContain("-export const a = 1;");
  expect(reply.text).toContain("+export const a = 3;");
  expect(reply.text).toContain("+++ b/fresh.ts");
  expect(reply.base).toBe(sha(reply.text));
});

test("a review job's diff is base to head, without the worktree's uncommitted edits", () => {
  const reply = at(2);
  expect(reply.status).toBe(200);
  expect(reply.text).toContain("+export const a = 2;");
  expect(reply.text).not.toContain("fresh.ts");
});

test("a job with no worktree, an investigate job and the wrong board have no diff", () => {
  expect([at(1).status, at(3).status, at(4).status]).toEqual([404, 404, 404]);
});

test("the diff cannot be saved", () => {
  expect(at(5).status).toBe(404);
});

test("the board and the server use one name for the diff", () => {
  expect(CLIENT_DIFF_FILE).toBe(DIFF_FILE);
});
