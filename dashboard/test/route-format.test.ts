import { expect, test } from "bun:test";
import { formatRoute, isNewPlace, parseRoute, type Route } from "@/lib/route-format.ts";

const board: Route = {
  board: "build",
  job: "",
  file: "",
  filter: "all",
  sessions: false,
  doc: "",
  section: "",
};
const docs: Route = { ...board, board: "", doc: "technical-handoff", section: "" };

test("a route round-trips through the hash", () => {
  const routes: Route[] = [
    board,
    { ...board, job: "fx-1" },
    { ...board, job: "fx-1", file: "spec.md" },
    { ...board, filter: "needs" },
    { ...board, job: "fx-1", file: "round 2/notes.md", filter: "done", sessions: true },
  ];
  for (const route of routes) {
    expect(parseRoute(formatRoute(route))).toEqual(route);
  }
  expect(formatRoute({ ...board, job: "fx-1", file: "spec.md", sessions: true })).toBe(
    "#/build/fx-1/spec.md?sessions",
  );
});

test("a bad or empty hash falls back to the board view and drops a file without a job", () => {
  expect(parseRoute("")).toEqual({ ...board, board: "" });
  expect(parseRoute("#/build?show=bogus").filter).toBe("all");
  expect(parseRoute("#/build/%E0%A4%A/x").job).toBe("");
  expect(formatRoute({ ...board, file: "spec.md" })).toBe("#/build");
  expect(formatRoute({ ...board, board: "" })).toBe("");
});

test("only a change of board, job, file or the Sessions drawer is a new history entry", () => {
  expect(isNewPlace(board, { ...board, filter: "needs" })).toBe(false);
  expect(isNewPlace(board, { ...board, job: "fx-1" })).toBe(true);
  expect(isNewPlace(board, { ...board, sessions: true })).toBe(true);
});

test("a docs page and its section round-trip, and #/docs opens the home page", () => {
  const routes: Route[] = [
    docs,
    { ...docs, section: "7-security-architecture" },
    { ...docs, doc: "guard-hooks" },
  ];
  for (const route of routes) {
    expect(parseRoute(formatRoute(route))).toEqual(route);
  }
  expect(formatRoute({ ...docs, section: "8-decisions" })).toBe(
    "#/docs/technical-handoff/8-decisions",
  );
  expect(parseRoute("#/docs")).toEqual(docs);
  expect(formatRoute({ ...board, doc: "harnesses" })).toBe("#/docs/harnesses");
});

test("opening or switching a docs page is a new history entry; moving between its sections is not", () => {
  expect(isNewPlace(board, docs)).toBe(true);
  expect(isNewPlace(docs, { ...docs, doc: "harnesses" })).toBe(true);
  expect(isNewPlace(docs, { ...docs, section: "2-the-problem" })).toBe(false);
});
