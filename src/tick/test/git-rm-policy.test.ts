import { expect, test } from "bun:test";
import { HARNESSES } from "../core/env.ts";
import { shellPolicy } from "../core/policy.ts";

for (const harness of HARNESSES) {
  test(`${harness}: git rm of a named path is allowed, git -C rm is not`, () => {
    const { deny, ask, allow } = shellPolicy(harness);
    expect(allow).toContain("git rm *");
    expect([...deny, ...ask].some((rule) => rule.startsWith("git rm"))).toBe(false);
    expect(deny).toContain("git -C *");
  });
}
