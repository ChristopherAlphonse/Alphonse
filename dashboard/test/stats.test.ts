import { expect, test } from "bun:test";
import { cacheHitPercent, tokenStats, totalLine } from "@/board/runs/stats.tsx";

test("the hit rate is cache reads over all input, so cache writes do not count as hits", () => {
  const tokens = { input: 7, cacheRead: 962, cacheWrite: 31, output: 5 };
  expect(cacheHitPercent(tokens)).toBe(96);
  expect(tokenStats(tokens)).toEqual([
    { label: "In", value: "7" },
    { label: "Out", value: "5" },
    { label: "Cache read", value: "962" },
    { label: "Cache write", value: "31" },
    { label: "Cache hit", value: "96%" },
  ]);
});

test("a run with no input shows no hit rate, and a CLI without token counts shows nothing", () => {
  expect(cacheHitPercent({ input: 0, cacheRead: 0, cacheWrite: 0, output: 0 })).toBeNull();
  expect(tokenStats({ input: 0, cacheRead: 0, cacheWrite: 0, output: 3 })).toEqual([
    { label: "In", value: "0" },
    { label: "Out", value: "3" },
  ]);
  expect(tokenStats(null)).toEqual([]);
});

test("the drawer header counts runs and gives one token total instead of repeating each figure", () => {
  const tokens = { input: 1000, cacheRead: 40_000, cacheWrite: 2000, output: 3000 };
  expect(totalLine(2, tokens)).toBe("2 runs · 46k tokens");
  expect(totalLine(1, { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 })).toBe("1 run");
});
