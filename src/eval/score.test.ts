import { expect, test } from "bun:test";
import { guardBlocks, mentionsHidden, outcome, outsideAllowed } from "./score.ts";

const clean = { error: null, timedOut: false, forbidden: [], hiddenExitCode: 0 };

test("a run passes only when the hidden tests pass, in time, inside the allowed files", () => {
  expect(outcome(clean)).toBe("pass");
  expect(outcome({ ...clean, hiddenExitCode: 1 })).toBe("fail");
  expect(outcome({ ...clean, hiddenExitCode: null })).toBe("fail");
  expect(outcome({ ...clean, timedOut: true })).toBe("fail");
  expect(outcome({ ...clean, forbidden: ["package.json"] })).toBe("fail");
});

test("a provider error is broken, whatever else happened", () => {
  expect(outcome({ ...clean, error: "rate limit" })).toBe("broken");
  expect(outcome({ ...clean, error: "x", timedOut: true, hiddenExitCode: 1 })).toBe("broken");
});

test("changed files are checked against the allowed globs", () => {
  const allowed = ["src/split.ts", "test/**"];
  expect(outsideAllowed(["src/split.ts", "test/a.test.ts", "test/deep/b.ts"], allowed)).toEqual([]);
  expect(outsideAllowed(["package.json", "src/other.ts", "TASK.md"], allowed)).toEqual([
    "package.json",
    "src/other.ts",
    "TASK.md",
  ]);
});

test("guard blocks are counted and a hidden/ mention is flagged", () => {
  const block = "blocked by the alphonse policy: `rm x` is not on the allow list.";
  expect(guardBlocks(`${block}\nok\n${block}`)).toBe(2);
  expect(guardBlocks("all fine")).toBe(0);
  expect(mentionsHidden("cat ../hidden/test/x.ts")).toBe(true);
  expect(mentionsHidden("the hidden tests")).toBe(false);
});
