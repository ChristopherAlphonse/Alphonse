import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { job, makeRoot, patchJob, removeRoot } from "./fixture.ts";

let root = "";

const rows = () =>
  job(root, ["queue"])
    .out.split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t"));
const actionOf = (id: string) => rows().find((row) => row[1] === id)?.[0];

beforeAll(() => {
  root = makeRoot();
  mkdirSync(join(root, ".planning", "alphonse"), { recursive: true });
  writeFileSync(
    join(root, ".planning", "alphonse", "config.json"),
    JSON.stringify({ harness: "claude", concurrency: 2 }),
  );
  for (const id of ["q-1", "q-2", "q-3", "q-4"]) {
    expect(job(root, ["create", id, `Queue ${id}`, "--quick"]).code).toBe(0);
  }
});
afterAll(() => removeRoot(root));

test("queue lists every job as action, id, stage, stage hint and job hint, separated by tabs", () => {
  const all = rows();
  expect(all.map((row) => row[1])).toEqual(["q-1", "q-2", "q-3", "q-4"]);
  for (const row of all) {
    expect(row).toHaveLength(5);
    expect(row[2]).toBe("spec");
    expect(row[3]?.length).toBeGreaterThan(0);
  }
});

test("queue lets only `concurrency` jobs run and makes the rest wait", () => {
  expect(rows().map((row) => row[0])).toEqual(["run", "run", "wait", "wait"]);
});

test("a retired job is done and frees its slot", () => {
  expect(job(root, ["retire", "q-1"]).code).toBe(0);
  expect(rows().map((row) => row[0])).toEqual(["done", "run", "run", "wait"]);
  expect(rows()[0]?.[3]).toBe("");
});

test("a job parked at needs-human holds and does not use a slot", () => {
  patchJob(root, "q-2", { stage: "needs-human", parked_from: "build" });
  expect(actionOf("q-2")).toBe("hold");
  expect(actionOf("q-3")).toBe("run");
  expect(actionOf("q-4")).toBe("run");
});

test("a forged stage is parked on the user by queue and then held", () => {
  patchJob(root, "q-3", { stage: "ship" });
  const row = rows().find((r) => r[1] === "q-3");
  expect(row?.slice(0, 3)).toEqual(["hold", "q-3", "needs-human"]);
});

test("wait refuses anything but 1 to 3600 whole seconds", () => {
  for (const seconds of ["0", "-1", "1.5", "3601", "abc", ""]) {
    const r = job(root, ["wait", seconds]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("wait takes a number of seconds, 1 to 3600");
  }
});

test("wait names the jobs that still wait on the user when the time runs out", () => {
  const r = job(root, ["wait", "1"]);
  expect(r.code).toBe(0);
  expect(r.out).toContain("STILL WAITING on q-2, q-3");
});

test("wait returns at once when no job waits on the user", () => {
  expect(job(root, ["retire", "q-2"]).code).toBe(0);
  expect(job(root, ["retire", "q-3"]).code).toBe(0);
  const r = job(root, ["wait", "5"]);
  expect(r.code).toBe(0);
  expect(r.out).toContain("nothing waits on you");
});

test("a review stage hint names every reviewer file and the investigate target", () => {
  expect(job(root, ["create", "q-inv", "Queue investigate", "--investigate"]).code).toBe(0);
  writeFileSync(
    join(root, ".planning", "alphonse", "jobs", "q-inv", "scope.md"),
    "STATUS: READY\n",
  );
  expect(job(root, ["advance", "q-inv", "review"]).code).toBe(0);
  expect(job(root, ["route", "q-inv", "architecture"]).code).toBe(0);
  const hint = rows().find((row) => row[1] === "q-inv")?.[4] ?? "";
  expect(hint).toContain(
    "write every one of: round-1/review-code.md, round-1/review-qa.md, round-1/review-test.md, round-1/review-architecture.md",
  );
  expect(hint).toContain("investigate job, no diff");
  expect(rows().find((row) => row[1] === "q-inv")?.[3]).not.toContain("write every one of");
});

test("a user note goes in the job hint, so jobs at the same stage print the same stage hint", () => {
  for (const id of ["q-a", "q-b"]) {
    expect(job(root, ["create", id, `Queue ${id}`, "--quick"]).code).toBe(0);
  }
  expect(job(root, ["brief", "q-a", "spec", "keep it small"]).code).toBe(0);
  const [a, b] = ["q-a", "q-b"].map((id) => rows().find((row) => row[1] === id) ?? []);
  expect(a?.[3]).toBe(b?.[3] ?? "");
  expect(a?.[3]).not.toContain("keep it small");
  expect(a?.[4]).toContain("USER NOTE for this stage, follow it: keep it small");
});
