import { expect, test } from "bun:test";
import { editorActsOn } from "@/board/action-files.ts";

test("the editor offers a job's action only on the file that action is about", () => {
  expect(editorActsOn("approve", "spec.md")).toBe(true);
  expect(editorActsOn("approve", "uat.md")).toBe(false);
  expect(editorActsOn("commit", "spec.md")).toBe(false);
  expect(editorActsOn("unblock", "notes.md")).toBe(false);
});
