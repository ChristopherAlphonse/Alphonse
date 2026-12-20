import { expect, test } from "bun:test";
import { summary } from "../../bin/status.ts";

test("summary lists two active jobs, then counts the rest", () => {
  const jobs = [
    { id: "a", stage: "build", round: 2, progress: [3, 7] },
    { id: "b", stage: "review", round: 1, progress: [0, 0] },
    { id: "c", stage: "spec", round: 0 },
    { id: "d", stage: "needs-human" },
    { id: "e", stage: "ready" },
    { id: "f", stage: "rejected" },
  ];
  expect(summary(jobs)).toBe(
    "alphonse: a build r2 3/7 | b review r1 | +1 more | 1 need you | 1 ready",
  );
  expect(summary([])).toBe("alphonse: idle");
});
