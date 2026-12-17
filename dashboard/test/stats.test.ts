import { expect, test } from "bun:test";
import { cacheHitPercent, tokenLine } from "@/board/runs/stats.tsx";

test("the hit rate is cache reads over all input, so cache writes do not count as hits", () => {
  const tokens = { input: 7, cacheRead: 962, cacheWrite: 31, output: 5 };
  expect(cacheHitPercent(tokens)).toBe(96);
  expect(tokenLine(tokens)).toBe("7 in · 31 cache write · 962 cache read · 96% cache hit · 5 out");
});

test("a run with no input shows no hit rate, and a CLI without token counts shows nothing", () => {
  expect(cacheHitPercent({ input: 0, cacheRead: 0, cacheWrite: 0, output: 0 })).toBeNull();
  expect(tokenLine({ input: 0, cacheRead: 0, cacheWrite: 0, output: 3 })).toBe("0 in · 3 out");
  expect(tokenLine(null)).toBe("");
});
