import { expect, test } from "bun:test";
import { editAllowed, pyRepr } from "../notes.ts";

test("pyRepr quotes like Python repr: single quotes unless the text holds only single quotes", () => {
  expect(pyRepr("abc")).toBe("'abc'");
  expect(pyRepr("it's")).toBe(`"it's"`);
  expect(pyRepr(`both ' and "`)).toBe(`'both \\' and "'`);
  expect(pyRepr(`say "hi"`)).toBe(`'say "hi"'`);
});

test("pyRepr escapes backslashes, newlines, tabs and control characters", () => {
  expect(pyRepr("a\\b")).toBe("'a\\\\b'");
  expect(pyRepr("a\nb\r\tc")).toBe("'a\\nb\\r\\tc'");
  expect(pyRepr("\u0001\u007f")).toBe("'\\x01\\x7f'");
});

test("pyRepr keeps non-ASCII text as it is", () => {
  expect(pyRepr("café ✓")).toBe("'café ✓'");
  expect(pyRepr("")).toBe("''");
});

test("an edit may change prose around a STATUS line but not the line itself", () => {
  const before = "STATUS: READY\n\nSome prose.\n";
  expect(editAllowed(before, "STATUS: READY\n\nOther prose.\n")).toBe(true);
  expect(editAllowed(before, "STATUS: BLOCKED\n\nSome prose.\n")).toBe(false);
});

test("an edit may not add, remove or reorder guarded lines", () => {
  const before = "STATUS: READY\nBLOCKERS: 0\n";
  expect(editAllowed(before, "STATUS: READY\n")).toBe(false);
  expect(editAllowed(before, `${before}REASON: x\n`)).toBe(false);
  expect(editAllowed(before, "BLOCKERS: 0\nSTATUS: READY\n")).toBe(false);
});

test("only upper-case labels of three letters or more are guarded", () => {
  expect(editAllowed("OK: a\nNote: b\n", "OK: z\nNote: y\n")).toBe(true);
  expect(editAllowed("ABC: a\n", "ABC: z\n")).toBe(false);
  expect(editAllowed("no guarded lines\n", "still none\n")).toBe(true);
});
