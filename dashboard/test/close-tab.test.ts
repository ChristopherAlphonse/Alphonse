import { expect, test } from "bun:test";
import { closeEditorTab } from "@/nav/close-tab.ts";

function editor({ dirty }: { dirty: boolean }, calls: string[]) {
  return {
    dirty: () => dirty,
    requestClose: () => calls.push("close"),
  };
}

test("a clean tab closes without coming to the front, so the active editor stays open", () => {
  const calls: string[] = [];
  closeEditorTab(editor({ dirty: false }, calls), () => calls.push("front"));
  expect(calls).toEqual(["close"]);
});

test("a dirty tab comes to the front before it asks about its unsaved changes", () => {
  const calls: string[] = [];
  closeEditorTab(editor({ dirty: true }, calls), () => calls.push("front"));
  expect(calls).toEqual(["front", "close"]);
});
