import { expect, test } from "bun:test";
import { insteadOf } from "../instead.ts";

test("a refused command gets the allowed way to do the same thing", () => {
  expect(insteadOf("git -C wt add a.ts")).toContain("only read");
  expect(insteadOf("git --no-pager log")).toContain("-C <dir>");
  expect(insteadOf("cp a b")).toContain("write tool");
  expect(insteadOf("/usr/bin/awk x f")).toContain("rg");
  expect(insteadOf("CI=1 bun test")).toContain("no wrapper");
});

test("a two-word rule wins over the command's own rule, and an unknown command has none", () => {
  expect(insteadOf("bun add left-pad")).toContain("--frozen-lockfile");
  expect(insteadOf("bun whatever")).toBe("");
  expect(insteadOf("constructor x")).toBe("");
  expect(insteadOf("")).toBe("");
});
