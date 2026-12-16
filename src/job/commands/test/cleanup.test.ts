import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_MAX_ROUNDS } from "../../../lib/config.ts";
import { asHuman, job, jobDir, makeRoot, patchJob, readJob, removeRoot } from "./fixture.ts";

let root = "";
const unblock = (id: string) => asHuman(root, `cmdUnblock(${JSON.stringify(id)});`);

beforeAll(() => {
  root = makeRoot();
  for (const [id, flag] of [
    ["cl-build", "--quick"],
    ["cl-review", "--investigate"],
    ["cl-prove", "--prove"],
    ["cl-spare", "--quick"],
  ] as const) {
    expect(job(root, ["create", id, `Clean ${id}`, flag]).code).toBe(0);
  }
});
afterAll(() => removeRoot(root));

const park = (id: string, parkedFrom: string) =>
  patchJob(root, id, {
    stage: "needs-human",
    parked_from: parkedFrom,
    round: 3,
    round_limit: 3,
    polished: true,
    note: "stuck",
  });

test("retire rejects a job, stamps its end and logs it", () => {
  const r = job(root, ["retire", "cl-spare"]);
  expect(r.code).toBe(0);
  expect(r.out.trim()).toBe("cl-spare: spec -> rejected");
  const after = readJob(root, "cl-spare");
  expect(after.stage).toBe("rejected");
  expect(after.ended).not.toBeNull();
});

test("retire refuses a job that already finished", () => {
  const r = job(root, ["retire", "cl-spare"]);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("cl-spare is already rejected");
});

test("unblock is a human action", () => {
  park("cl-build", "build");
  const r = job(root, ["unblock", "cl-build"]);
  expect(r.code).not.toBe(0);
  expect(readJob(root, "cl-build").stage).toBe("needs-human");
});

test("unblock refuses a job that is not parked", () => {
  const r = unblock("cl-prove");
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("cl-prove is at prove");
});

test("unblock sends a parked build back to build with a fresh round budget and a clean note", () => {
  const r = unblock("cl-build");
  expect(r.code).toBe(0);
  const after = readJob(root, "cl-build");
  expect(after).toMatchObject({ stage: "build", polished: false, note: "" });
  expect(after.round_limit).toBe(after.round + DEFAULT_MAX_ROUNDS);
  expect(readFileSync(join(root, ".planning", "alphonse", "audit.log"), "utf8")).toContain(
    `"action": "unblock", "job": "cl-build", "detail": "-> build; round limit ${after.round_limit}"`,
  );
});

test("unblock returns a review job to the stage it was parked from, or to scope", () => {
  park("cl-review", "review");
  expect(unblock("cl-review").code).toBe(0);
  expect(readJob(root, "cl-review").stage).toBe("review");
  park("cl-review", "");
  expect(unblock("cl-review").code).toBe(0);
  expect(readJob(root, "cl-review").stage).toBe("scope");
});

test("unblock returns a prove job to prove", () => {
  park("cl-prove", "");
  expect(unblock("cl-prove").code).toBe(0);
  expect(readJob(root, "cl-prove").stage).toBe("prove");
});

test("prune keeps a worktree folder that no job owns and says how to remove it", () => {
  mkdirSync(join(root, ".worktrees", "stray"), { recursive: true });
  const r = job(root, ["prune"]);
  expect(r.code).toBe(0);
  expect(r.err).toContain("kept");
  expect(r.err).toContain("stray: no job owns it");
  expect(r.err).toContain("git worktree remove");
  expect(existsSync(join(root, ".worktrees", "stray"))).toBe(true);
});

test("prune leaves jobs that are still running and their folders in place", () => {
  const r = job(root, ["prune"]);
  expect(r.code).toBe(0);
  expect(existsSync(jobDir(root, "cl-build"))).toBe(true);
  expect(existsSync(jobDir(root, "cl-spare"))).toBe(true);
});

test("archiving finished jobs moves ready and rejected jobs off the board and leaves the rest", () => {
  patchJob(root, "cl-review", { stage: "ready" });
  const r = asHuman(root, "cmdArchiveFinished();");
  expect(r.code).toBe(0);
  const archive = join(root, ".planning", "alphonse", "archive");
  expect(existsSync(join(archive, "cl-review"))).toBe(true);
  expect(existsSync(join(archive, "cl-spare"))).toBe(true);
  expect(existsSync(jobDir(root, "cl-review"))).toBe(false);
  expect(existsSync(jobDir(root, "cl-prove"))).toBe(true);
});
