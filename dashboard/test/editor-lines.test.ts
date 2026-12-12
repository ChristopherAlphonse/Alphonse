import { expect, test } from "bun:test";
import {
  MAX_QUOTE_LENGTH,
  buildCommentText,
  formatLineRange,
  guardedLineNumbers,
  guardedLines,
  lineAtPosition,
  lineCount,
  lineEndOffset,
  lineStartOffset,
  quoteForLines,
  squashQuote,
} from "../editor-lines.ts";

const text = "alpha\nbeta\n\ngamma";

test("guardedLines keeps only lines that start with three or more capitals and a colon", () => {
  const source = "NEEDS: you\nok\nAB: short\nlower: no\n BLOCKERS: indented\nSTATUS: done";
  expect(guardedLines(source)).toEqual(["NEEDS: you", "STATUS: done"]);
  expect(guardedLines("nothing here")).toEqual([]);
});

test("guardedLineNumbers is 1-based and agrees with guardedLines", () => {
  const source = "intro\nNEEDS: a\nbody\nSTATUS: b";
  expect([...guardedLineNumbers(source)]).toEqual([2, 4]);
  expect(guardedLineNumbers("").size).toBe(0);
});

test("lineCount counts a trailing newline as an empty last line", () => {
  expect(lineCount("")).toBe(1);
  expect(lineCount("a\nb")).toBe(2);
  expect(lineCount("a\nb\n")).toBe(3);
});

test("formatLineRange collapses a single line", () => {
  expect(formatLineRange(4, 4)).toBe("4");
  expect(formatLineRange(4, 7)).toBe("4-7");
});

test("lineStartOffset and lineEndOffset bracket each line", () => {
  expect(lineStartOffset(text, 1)).toBe(0);
  expect(lineStartOffset(text, 2)).toBe(6);
  expect(lineStartOffset(text, 4)).toBe(12);
  expect(lineEndOffset(text, 1)).toBe(5);
  expect(lineEndOffset(text, 3)).toBe(11);
  expect(lineEndOffset(text, 4)).toBe(text.length);
  expect(text.slice(lineStartOffset(text, 2), lineEndOffset(text, 2))).toBe("beta");
});

test("a line number past the end clamps to the text length", () => {
  expect(lineStartOffset(text, 99)).toBe(text.length);
  expect(lineEndOffset(text, 99)).toBe(text.length);
});

test("lineAtPosition maps an offset back to its line", () => {
  expect(lineAtPosition(text, 0)).toBe(1);
  expect(lineAtPosition(text, 5)).toBe(1);
  expect(lineAtPosition(text, 6)).toBe(2);
  expect(lineAtPosition(text, text.length)).toBe(4);
});

test("quoteForLines returns the inclusive 1-based slice", () => {
  expect(quoteForLines(text, 2, 3)).toBe("beta\n");
  expect(quoteForLines(text, 1, 1)).toBe("alpha");
  expect(quoteForLines(text, 4, 9)).toBe("gamma");
});

test("squashQuote trims, collapses whitespace and caps the length", () => {
  expect(squashQuote("  a \n\t b   c  ")).toBe("a b c");
  expect(squashQuote("x".repeat(MAX_QUOTE_LENGTH + 50))).toHaveLength(MAX_QUOTE_LENGTH);
});

test("buildCommentText names the job file, the line range and the quote", () => {
  const body = buildCommentText("job-1", "spec.md", [3, 5], "the quote", "make it shorter").split(
    "\n",
  );
  expect(body[0]).toBe("Comment on .planning/alphonse/jobs/job-1/spec.md, lines 3-5 (job job-1):");
  expect(body[1]).toBe("> the quote");
  expect(body[2]).toBe("make it shorter");
  expect(body[3]).toContain("Re-find the quoted text");
  expect(buildCommentText("j", "f.md", [2, 2], "q", "n")).toContain("lines 2 (job j)");
});
