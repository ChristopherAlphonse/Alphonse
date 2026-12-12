import { expect, mock, test } from "bun:test";

// editor-file pulls in the preview and mermaid frame, which touch `window` on import.
void mock.module("/static/editor/file.js", () => ({ isDirty: () => false }));
const { parseEditorState } = await import("../editor/state.ts");

const valid = {
  draft: "d",
  hidden: true,
  lines: [2, 4] as [number, number],
  threads: [{ firstLine: 1, lastLine: 2, quote: "q", note: "n", answer: "a" }],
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
