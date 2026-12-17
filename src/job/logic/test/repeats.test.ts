import { expect, test } from "bun:test";
import { findRepeats, fixJobId } from "../repeats.ts";

const gate = (job: string, reasons: string) => ({
  ts: "2026-12-17T00:00:00Z",
  actor: "agent",
  action: "gate",
  job,
  detail: `FAIL (${reasons})`,
});

test("a harness reason seen twice is a repeat, with every job it hit", () => {
  const repeats = findRepeats(
    [
      gate("a", "protected paths touched: .github/x.yml"),
      gate("b", "protected paths touched: .env; no tests changed"),
    ],
    [],
  );
  expect(repeats).toEqual([
    {
      signature: "gate: protected paths touched",
      count: 2,
      jobs: ["a", "b"],
      last: "2026-12-17T00:00:00Z",
    },
  ]);
});

test("a configured check failing is the project's code, not a repeat", () => {
  const lines = [gate("a", "test failed"), gate("a", "test failed"), gate("b", "lint failed")];
  expect(findRepeats(lines, ["test", "lint"])).toEqual([]);
});

test("blocked reasons that differ only in paths and numbers share a signature", () => {
  const status = (job: string, detail: string) => ({ action: "status", job, detail });
  const repeats = findRepeats(
    [
      status("a", "build BLOCKED: cannot run src/a.ts on port 3000"),
      status("b", "build BLOCKED: cannot run lib/b.ts on port 4000"),
      status("c", "build READY"),
    ],
    [],
  );
  expect(repeats.map((repeat) => [repeat.signature, repeat.count])).toEqual([
    ["blocked: cannot run <path> on port #", 2],
  ]);
});

test("a single failure is not a repeat, and fix job ids are stable per signature", () => {
  expect(findRepeats([gate("a", "no tests changed")], [])).toEqual([]);
  expect(fixJobId("gate: no tests changed")).toBe(fixJobId("gate: no tests changed"));
  expect(fixJobId("gate: no tests changed")).toMatch(/^fix-[0-9a-f]{8}$/);
});
