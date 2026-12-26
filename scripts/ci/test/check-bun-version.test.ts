import { expect, test } from "bun:test";
import { bunVersionProblem } from "../check-bun-version.ts";

test("a Bun older than the required range is refused with both versions", () => {
  const problem = bunVersionProblem("1.3.14", ">=1.4.5");

  expect(problem).toContain("1.3.14");
  expect(problem).toContain(">=1.4.5");
});

test("the minimum and anything newer are accepted", () => {
  expect(bunVersionProblem("1.4.5", ">=1.4.5")).toBeNull();
  expect(bunVersionProblem("1.5.0", ">=1.4.5")).toBeNull();
});
