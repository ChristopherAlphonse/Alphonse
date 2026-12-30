import { expect, test } from "bun:test";
import { FOLDER_READS } from "../../../bin/guard-lib/folder-git.ts";
import { HARNESSES } from "../core/env.ts";
import { shellPolicy } from "../core/policy.ts";

for (const harness of HARNESSES) {
  test(`${harness}: git rm of a named path is allowed, git -C only reads`, () => {
    const { deny, ask, allow } = shellPolicy(harness);
    expect(allow).toContain("git rm *");
    expect([...deny, ...ask].some((rule) => rule.startsWith("git rm"))).toBe(false);
    expect(allow.filter((rule) => rule.startsWith("git -C "))).toEqual(
      harness === "claude"
        ? []
        : FOLDER_READS.flatMap((read) => [`git -C * ${read}`, `git -C * ${read} *`]),
    );
  });
}

test("no Claude Code allow rule has a * before the git subcommand, which it warns about at startup", () => {
  expect(shellPolicy("claude").allow.filter((rule) => /^git (-\S+ )*\*./.test(rule))).toEqual([]);
});
