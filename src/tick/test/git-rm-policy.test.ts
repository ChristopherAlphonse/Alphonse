import { expect, test } from "bun:test";
import { shellPolicy } from "../core/policy.ts";

test("git rm of a named path is allowed, git -C rm is not", () => {
  const { deny, ask, allow } = shellPolicy();
  expect(allow).toContain("git rm *");
  expect([...deny, ...ask].some((rule) => rule.startsWith("git rm"))).toBe(false);
  expect(deny).toContain("git -C *");
});
