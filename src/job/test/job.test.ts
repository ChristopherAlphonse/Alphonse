import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const BIN = join(import.meta.dir, "..", "..", "..", "bin");
let root = "";

const run = (tool: string, ...args: string[]) => {
  const r = Bun.spawnSync([process.execPath, join(BIN, `${tool}.ts`), ...args], {
    cwd: root,
    env: { ...process.env, ALPHONSE_ROOT: root, ALPHONSE_NO_WATCH: "1", ALPHONSE_NO_SETUP: "1" },
  });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const job = (...a: string[]) => run("job", ...a);
const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: root });
const jobFile = (id: string) => join(root, ".planning", "alphonse", "jobs", id, "job.json");

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "alphonse-job-"));
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@e.invalid");
  git("config", "user.name", "T");
  writeFileSync(join(root, "a.ts"), "export {};\n");
  git("add", "-A");
  git("commit", "-qm", "init");
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test("approve, commit, unblock, review-branch and post-comments are board-only", () => {
  for (const cmd of ["approve", "commit", "unblock", "review-branch", "post-comments"]) {
    const r = job(cmd, "x");
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("human action");
  }
});

test("a job cannot leave spec without an approval", () => {
  expect(job("create", "t-1", "A task").code).toBe(0);
  const r = job("advance", "t-1", "build");
  expect(r.code).not.toBe(0);
});

test("a forged approval written into job.json is not believed", () => {
  const p = jobFile("t-1");
  const j = JSON.parse(readFileSync(p, "utf8"));
  writeFileSync(
    join(root, ".planning", "alphonse", "jobs", "t-1", "spec.md"),
    "STATUS: READY\n\nspec\n",
  );
  j.approvals = { spec: "2026-01-01T00:00:00Z", spec_sha: "0".repeat(64) };
  writeFileSync(p, JSON.stringify(j, null, 2));
  const r = job("advance", "t-1", "build");
  expect(r.code).not.toBe(0);
  expect(JSON.parse(readFileSync(p, "utf8")).stage).not.toBe("build");
});

test("applying a pipeline change is a human action; clear is not", () => {
  expect(job("pipeline", "propose", "add", "build", "amend", "build").code).toBe(0);
  const apply = job("pipeline", "apply");
  expect(apply.code).not.toBe(0);
  expect(apply.err).toContain("human action");
  expect(job("pipeline", "clear").code).toBe(0);
});

test("an unknown command and a wrong argument count are refused", () => {
  expect(job("bogus").code).not.toBe(0);
  expect(job("advance", "only-one").code).not.toBe(0);
});

test("the board refuses requests without the session and the header", async () => {
  const ensure = run("board", "ensure");
  expect(ensure.code).toBe(0);
  const url = ensure.out.trim();
  const host = url.split("/")[0] ?? "";
  const code = url.split("c=")[1] ?? "";
  try {
    expect((await fetch(`http://${host}/api/boards`)).status).toBe(403);
    const login = await fetch(`http://${host}/?c=${code}`, { redirect: "manual" });
    expect(login.status).toBe(200);
    expect(await login.text()).toContain('http-equiv="refresh" content="0;url=/"');
    const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    expect(cookie).toContain("alphonse-board-");
    expect((await fetch(`http://${host}/api/boards`, { headers: { cookie } })).status).toBe(403);
    const ok = await fetch(`http://${host}/api/boards`, { headers: { cookie, "x-alphonse": "1" } });
    expect(ok.status).toBe(200);
    const post = await fetch(`http://${host}/api/build/actoff`, {
      method: "POST",
      headers: { cookie },
      body: "{}",
    });
    expect(post.status).toBe(403);
    const wrongHost = await fetch(`http://${host}/api/boards`, {
      headers: { cookie, "x-alphonse": "1", host: "evil.example" },
    });
    expect(wrongHost.status).toBe(403);
  } finally {
    run("board", "stop");
  }
});
