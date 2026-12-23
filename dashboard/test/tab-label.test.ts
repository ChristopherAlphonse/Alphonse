import { expect, test } from "bun:test";
import { fileKind, sharedFileNames } from "@/nav/tab-label.ts";

test("only names open in more than one tab need the job id beside them", () => {
  expect(sharedFileNames(["spec.md", "pr-body.md", "spec.md"])).toEqual(new Set(["spec.md"]));
  expect(sharedFileNames(["spec.md", "changes.diff"])).toEqual(new Set());
});

test("a tab's icon kind follows its file extension", () => {
  expect(fileKind("spec.md")).toBe("md");
  expect(fileKind("changes.diff")).toBe("diff");
  expect(fileKind("checks.log")).toBe("file");
});
