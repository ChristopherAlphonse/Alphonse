import { expect, test } from "bun:test";
import { editAllowed, quoteLiteral } from "../notes.ts";

test("quoteLiteral uses single quotes unless the text holds only single quotes", () => {
  expect(quoteLiteral("abc")).toBe("'abc'");
  expect(quoteLiteral("it's")).toBe(`"it's"`);
  expect(quoteLiteral(`both ' and "`)).toBe(`'both \\' and "'`);
  expect(quoteLiteral(`say "hi"`)).toBe(`'say "hi"'`);
});

test("quoteLiteral escapes backslashes, newlines, tabs and control characters", () => {
  expect(quoteLiteral("a\\b")).toBe("'a\\\\b'");
  expect(quoteLiteral("a\nb\r\tc")).toBe("'a\\nb\\r\\tc'");
  expect(quoteLiteral("\u0001\u007f")).toBe("'\\x01\\x7f'");
});

test("quoteLiteral keeps non-ASCII text as it is", () => {
  expect(quoteLiteral("café ✓")).toBe("'café ✓'");
  expect(quoteLiteral("")).toBe("''");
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
