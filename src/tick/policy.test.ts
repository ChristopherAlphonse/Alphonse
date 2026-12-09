import { expect, test } from "bun:test";
import { HARNESSES } from "./env.ts";
import { NO_READ, claudeRules, kiroPermissions, opencodeRules, shellPolicy } from "./policy.ts";

test("every CLI refuses shell commands that name or print the held-out runs", () => {
  for (const harness of HARNESSES) {
    const { deny } = shellPolicy(harness);
    expect(deny).toContain("*runs-heldout*");
    expect(deny).toContain("*stats --heldout*");
  }
});

test("claude denies reading the held-out runs", () => {
  for (const glob of NO_READ) {
    expect(claudeRules("deny")).toContain(`Read(${glob})`);
  }
});

test("opencode denies reading the held-out runs", () => {
  for (const glob of NO_READ) {
    expect(opencodeRules()).toContainEqual({ action: "read", resource: glob, effect: "deny" });
  }
});

test("kiro denies reading the held-out runs", () => {
  const rules = JSON.stringify(kiroPermissions(null));
  expect(rules).toContain(
    JSON.stringify({ capability: "fs_read", effect: "deny", match: NO_READ }),
  );
});
