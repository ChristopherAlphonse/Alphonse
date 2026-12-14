import { afterAll, beforeAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asHuman, job, jobDir, makeRoot, patchJob, readJob, removeRoot } from "./fixture.ts";

let root = "";
const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: root });
const approve = (id: string, what = "spec") =>
  asHuman(root, `cmdApprove(${JSON.stringify(id)}, ${JSON.stringify(what)});`);
const specPath = (id: string) => join(jobDir(root, id), "spec.md");

beforeAll(() => {
  root = makeRoot();
  for (const id of ["ap-1", "ap-2", "ap-3"]) {
    expect(job(root, ["create", id, `Approve ${id}`, "--quick"]).code).toBe(0);
  }
});
afterAll(() => removeRoot(root));

test("approve is refused outside the board, with no change to the job", () => {
  const r = job(root, ["approve", "ap-1", "spec"]);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("human action");
  expect(readJob(root, "ap-1").approvals).toEqual({});
});

test("approve takes only the spec", () => {
  const r = approve("ap-1", "commit");
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("only the spec is approved here");
});

test("approve needs a spec.md in the job folder", () => {
  const r = approve("ap-1");
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("spec.md missing");
  expect(readJob(root, "ap-1").stage).toBe("spec");
});

test("approve refuses a job whose stage in job.json was edited away from the audit log", () => {
  patchJob(root, "ap-3", { stage: "build" });
  const r = approve("ap-3");
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("audit log says spec");
});

test("approve without the ticket branch is refused and records no approval", () => {
  git("branch", "-D", "feature/AP-1");
  writeFileSync(specPath("ap-1"), "STATUS: READY\n\nspec\n");
  const r = approve("ap-1");
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("feature/AP-1 does not exist");
  const after = readJob(root, "ap-1");
  expect(after.stage).toBe("spec");
  expect(after.approvals.spec).toBeUndefined();
});

test("approve records the spec hash and moves the job to build in one step", () => {
  git("branch", "feature/AP-1");
  const r = approve("ap-1");
  expect(r.code).toBe(0);
  expect(r.out.trim()).toBe("ap-1: spec -> build");
  const after = readJob(root, "ap-1");
  expect(after.stage).toBe("build");
  expect(after.approvals.spec_sha).toBe(
    createHash("sha256")
      .update(readFileSync(specPath("ap-1")))
      .digest("hex"),
  );
  const log = readFileSync(join(root, ".planning", "alphonse", "audit.log"), "utf8");
  expect(log).toContain('"actor": "human", "action": "approve", "job": "ap-1"');
});

test("approve refuses a job that already left spec", () => {
  const r = approve("ap-1");
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("ap-1 is at build");
});
