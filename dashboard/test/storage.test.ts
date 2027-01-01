import { afterAll, beforeAll, beforeEach, expect, spyOn, test } from "bun:test";

const store = new Map<string, string>();
const localStorageStub = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
};
// storage.ts registers a pagehide listener on import, so `window` must exist while it loads.
const globals = globalThis as Record<string, unknown>;
globals["window"] = { addEventListener: () => null };
globals["localStorage"] = localStorageStub;
const { readEditors, restoreLayout } = await import("../store/storage.ts");
delete globals["window"];

beforeAll(() => {
  globals["localStorage"] = localStorageStub;
});
afterAll(() => {
  delete globals["localStorage"];
});
beforeEach(() => store.clear());

const editorState = {
  draft: "",
  hidden: false,
  lines: [1, 1] as [number, number],
  threads: [],
  unsaved: null,
  base: "b",
  editorScroll: 0,
  previewScroll: 0,
};
const layout = { order: ["a", "b"], active: "a", sideCollapsed: false };

test("restoreLayout returns null when nothing is saved or the JSON is corrupt", () => {
  expect(restoreLayout()).toBeNull();
  store.set("alphonse.board", "{not json");
  expect(restoreLayout()).toBeNull();
});

test("restoreLayout rejects a layout with a wrong field type", () => {
  for (const patch of [{ order: "a" }, { active: 3 }, { sideCollapsed: "no" }]) {
    store.set("alphonse.board", JSON.stringify({ ...layout, ...patch }));
    expect(restoreLayout()).toBeNull();
  }
});

test("restoreLayout reads a saved layout and keeps edside only when it is a boolean", () => {
  store.set("alphonse.board", JSON.stringify({ ...layout, edside: true, openTabs: ["a"] }));
  expect(restoreLayout()).toEqual({ ...layout, edside: true });
  store.set("alphonse.board", JSON.stringify({ ...layout, edside: "yes" }));
  expect(restoreLayout()).toEqual(layout);
});

test("readEditors falls back to empty on missing or wrong-shaped data", () => {
  const empty = { open: [], active: null };
  expect(readEditors()).toEqual(empty);
  store.set("alphonse.editors", JSON.stringify({ open: "x" }));
  expect(readEditors()).toEqual(empty);
});

test("readEditors falls back to empty on corrupt JSON and logs why", () => {
  using log = spyOn(console, "log").mockImplementation(() => undefined);
  store.set("alphonse.editors", "{oops");
  expect(readEditors()).toEqual({ open: [], active: null });
  expect(log).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledWith("saved editors unreadable", expect.any(SyntaxError));
});

test("readEditors keeps valid editors, drops bad ones and ignores a non-string active key", () => {
  const good = { boardId: "b", jobId: "j", fileName: "spec.md", state: editorState };
  store.set(
    "alphonse.editors",
    JSON.stringify({
      open: [good, { ...good, jobId: 1 }, { ...good, state: { draft: 1 } }, null],
      active: 7,
    }),
  );
  expect(readEditors()).toEqual({ open: [good], active: null });
  store.set("alphonse.editors", JSON.stringify({ open: [good], active: "b/j/spec.md" }));
  expect(readEditors().active).toBe("b/j/spec.md");
});

test("readEditors drops a saved changes.diff tab and keeps the other tabs in order", () => {
  const tab = (fileName: string) => ({ boardId: "b", jobId: "j", fileName, state: editorState });
  const open = [tab("spec.md"), tab("changes.diff"), tab("report.md")];
  store.set("alphonse.editors", JSON.stringify({ open, active: "b/j/changes.diff" }));
  expect(readEditors().open).toEqual([tab("spec.md"), tab("report.md")]);
});
