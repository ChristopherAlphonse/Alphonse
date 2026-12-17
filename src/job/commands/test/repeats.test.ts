import { afterAll, beforeAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { job, makeRoot, readJob, removeRoot } from "./fixture.ts";

let root = "";

const failGate = (jid: string, reason: string) => {
  const state = join(root, ".planning", "alphonse");
  mkdirSync(state, { recursive: true });
  const line = {
    ts: "2026-12-17T00:00:00Z",
    actor: "agent",
    action: "gate",
    job: jid,
    detail: `FAIL (${reason})`,
  };
  appendFileSync(join(state, "audit.log"), `${JSON.stringify(line)}\n`);
};

beforeAll(() => {
  root = makeRoot();
});
afterAll(() => removeRoot(root));

test("repeats lists a failure seen twice and --open makes one fix job with a spec brief", () => {
  failGate("a", "no tests changed");
  expect(job(root, ["repeats", "--open"]).out).toBe("");
  failGate("b", "no tests changed");
  const listed = job(root, ["repeats"]);
  expect(listed.code).toBe(0);
  const [count, jid = "", signature, jobs] = listed.out.trim().split("\t");
  expect([count, signature, jobs]).toEqual(["2x", "gate: no tests changed", "a,b"]);
  expect(job(root, ["repeats", "--open"]).code).toBe(0);
  const fix = readJob(root, jid);
  expect(fix.stage).toBe("spec");
  expect(fix.title).toBe("Stop a repeated failure: gate: no tests changed");
  expect(fix.briefs.spec).toContain("happened 2 times (jobs: a, b)");
});

test("--open does not make the same fix job twice", () => {
  const again = job(root, ["repeats", "--open"]);
  expect(again.code).toBe(0);
  expect(again.out.split("\n").filter((line) => line.startsWith("fix-"))).toEqual([]);
});

test("repeats refuses an unknown flag", () => {
  expect(job(root, ["repeats", "--bogus"]).code).not.toBe(0);
});
