import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { job, jobDir, makeRoot, patchJob, readJob, removeRoot } from "./fixture.ts";

let root = "";

beforeAll(() => {
  root = makeRoot();
  for (const id of ["m-1", "m-2"]) {
    expect(job(root, ["create", id, `Move ${id}`]).code).toBe(0);
  }
});
afterAll(() => removeRoot(root));

test("route sets the base reviewers plus the extras, sorted and printed", () => {
  const r = job(root, ["route", "m-1", "security,architecture"]);
  expect(r.code).toBe(0);
  expect(r.out.trim()).toBe("code,qa,test,architecture,security");
  expect(readJob(root, "m-1").reviewers).toEqual([
    "code",
    "qa",
    "test",
    "architecture",
    "security",
  ]);
});

test("route with no extras goes back to the base reviewers", () => {
  expect(job(root, ["route", "m-1", ""]).out.trim()).toBe("code,qa,test");
});

test("route names every unknown reviewer, sorted, and changes nothing", () => {
  const before = readJob(root, "m-2").reviewers;
  const r = job(root, ["route", "m-2", "zeta,security,alpha"]);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("unknown reviewers ['alpha', 'zeta']");
  expect(readJob(root, "m-2").reviewers).toEqual(before);
});

test("route ignores empty entries between commas", () => {
  expect(job(root, ["route", "m-2", ",security,"]).out.trim()).toBe("code,qa,test,security");
});

test("progress stores two whole numbers", () => {
  expect(job(root, ["progress", "m-1", "2", "5"]).code).toBe(0);
  expect(readJob(root, "m-1").progress).toEqual([2, 5]);
});

test("progress refuses anything but digits and leaves the old value", () => {
  for (const [done, total] of [
    ["x", "5"],
    ["2", ""],
    ["-1", "5"],
    ["1.5", "5"],
    ["2", "5 "],
  ]) {
    const r = job(root, ["progress", "m-1", done ?? "", total ?? ""]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("progress takes two whole numbers");
  }
  expect(readJob(root, "m-1").progress).toEqual([2, 5]);
});

test("advance refuses a move the workflow does not allow", () => {
  const r = job(root, ["advance", "m-1", "ready"]);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("spec -> ready is not a legal move");
  expect(readJob(root, "m-1").stage).toBe("spec");
});

test("advance auto with no justified move refuses with a reason", () => {
  const r = job(root, ["advance", "m-1", "auto"]);
  expect(r.code).not.toBe(0);
  expect(r.err.trim().length).toBeGreaterThan("refused: ".length);
  expect(readJob(root, "m-1").stage).toBe("spec");
});

test("advance refuses a terminal job", () => {
  expect(job(root, ["retire", "m-2"]).code).toBe(0);
  const r = job(root, ["advance", "m-2", "build"]);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("m-2 is rejected, only the user can move it");
});

test("advance refuses a job parked at needs-human", () => {
  patchJob(root, "m-1", { stage: "needs-human", parked_from: "spec" });
  const r = job(root, ["advance", "m-1", "build"]);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("only the user can move it");
  patchJob(root, "m-1", { stage: "spec", parked_from: "" });
});

test("stack prints the skills detected from the changed files, empty when there are none", () => {
  const r = job(root, ["stack", "m-1"]);
  expect(r.code).toBe(0);
  expect(r.out.trim()).toBe("");
  expect(readJob(root, "m-1").stack).toEqual([]);
});

test("note keeps the trimmed text and caps it at 200 characters", () => {
  expect(job(root, ["note", "m-1", `  ${"x".repeat(250)}  `]).code).toBe(0);
  const [entry] = readJob(root, "m-1").activity.slice(-1);
  expect(entry.text).toBe("x".repeat(200));
});

test("note keeps only the last 30 entries", () => {
  for (let n = 0; n < 32; n++) {
    expect(job(root, ["note", "m-1", `note ${n}`]).code).toBe(0);
  }
  const { activity } = readJob(root, "m-1");
  expect(activity).toHaveLength(30);
  expect(activity.at(-1).text).toBe("note 31");
  expect(activity[0].text).toBe("note 2");
});

test("a blank note is refused", () => {
  const r = job(root, ["note", "m-1", "   "]);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain("note text is empty");
});

test("brief sets, trims and clears the brief of a stage", () => {
  expect(job(root, ["brief", "m-1", "spec", "  focus on auth  "]).code).toBe(0);
  expect(readJob(root, "m-1").briefs).toEqual({ spec: "focus on auth" });
  expect(job(root, ["brief", "m-1", "spec", "   "]).code).toBe(0);
  expect(readJob(root, "m-1").briefs).toEqual({});
});

test("brief caps the text at 1000 characters", () => {
  job(root, ["brief", "m-1", "spec", "y".repeat(1500)]);
  expect(readJob(root, "m-1").briefs.spec).toBe("y".repeat(1000));
});

test("brief refuses a stage the workflow does not have and quotes it", () => {
  const r = job(root, ["brief", "m-1", "it's", "text"]);
  expect(r.code).not.toBe(0);
  expect(r.err).toContain(`no stage "it's"`);
});

test("a command on an unknown job fails without creating anything", () => {
  for (const args of [
    ["route", "nope", ""],
    ["progress", "nope", "1", "2"],
    ["note", "nope", "x"],
  ]) {
    expect(job(root, args).code).not.toBe(0);
  }
  expect(existsSync(jobDir(root, "nope"))).toBe(false);
});
