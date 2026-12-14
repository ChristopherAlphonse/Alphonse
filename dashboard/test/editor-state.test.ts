import { expect, test } from "bun:test";
import { openingText, parseEditorState, restoredThreads } from "../editor/state.ts";
import type { EditorState } from "../editor/types.ts";

const savedThread = { firstLine: 1, lastLine: 2, quote: "q", note: "n", answer: "a" };
const valid: EditorState = {
  draft: "d",
  hidden: true,
  lines: [2, 4],
  threads: [savedThread],
  unsaved: null,
  base: "b",
  editorScroll: 10,
  previewScroll: 0,
};

test("parseEditorState accepts a complete saved state", () => {
  expect(parseEditorState(valid)).toEqual(valid);
  expect(parseEditorState({ ...valid, unsaved: "edited" })?.unsaved).toBe("edited");
});

test("parseEditorState rejects anything that is not a full record", () => {
  expect(parseEditorState(null)).toBeNull();
  expect(parseEditorState([])).toBeNull();
  const broken: Record<string, unknown>[] = [
    { draft: 1 },
    { hidden: "yes" },
    { lines: [0, 3] },
    { lines: [1.5, 3] },
    { lines: [1] },
    { lines: "1-3" },
    { threads: {} },
    { unsaved: 5 },
    { base: null },
    { editorScroll: Number.NaN },
    { previewScroll: "0" },
  ];
  for (const patch of broken) {
    expect(parseEditorState({ ...valid, ...patch })).toBeNull();
  }
});

test("parseEditorState drops malformed threads and keeps the good ones", () => {
  const good = valid.threads[0];
  const parsed = parseEditorState({
    ...valid,
    threads: [
      good,
      null,
      { ...good, firstLine: 0 },
      { ...good, answer: 1 },
      { ...good, note: "n2" },
    ],
  });
  expect(parsed?.threads.map((thread) => thread.note)).toEqual(["n", "n2"]);
});

test("openingText keeps unsaved edits only when they were made against the file on disk", () => {
  const opened = (initial: EditorState | null) => openingText({ text: "disk", base: "b", initial });
  expect(opened(null)).toBe("disk");
  expect(opened(valid)).toBe("disk");
  expect(opened({ ...valid, unsaved: "edited" })).toBe("edited");
  expect(opened({ ...valid, unsaved: "edited", base: "older" })).toBe("disk");
});

test("restoredThreads marks questions that lost their answer to a reload", () => {
  expect(restoredThreads(null)).toEqual([]);
  const threads = restoredThreads({ ...valid, threads: [{ ...savedThread, answer: "" }] });
  expect(threads[0]?.answer).toBe("No answer arrived before the page reloaded.");
  expect(restoredThreads(valid)[0]?.answer).toBe("a");
});
