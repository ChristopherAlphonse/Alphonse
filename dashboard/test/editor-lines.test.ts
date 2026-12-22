import { expect, test } from "bun:test";
import { DIFF_FILE } from "@/editor/markup.ts";
import {
  MAX_QUOTE_LENGTH,
  buildCommentText,
  findSourceLine,
  formatLineRange,
  guardedLineNumbers,
  guardedLines,
  lineAtPosition,
  lineCount,
  lineEndOffset,
  lineStartOffset,
  linesForPreviewText,
  linesForSelection,
  quoteForLines,
  renderedLineText,
  squashQuote,
} from "../editor/lines.ts";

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

test("a comment on the job's diff names the diff, not a job-folder file, and asks to find the lines in the changed files", () => {
  const body = buildCommentText(
    "job-1",
    DIFF_FILE,
    [7, 9],
    "+const a = 3;",
    "use a constant",
  ).split("\n");
  expect(body[0]).toBe(
    `Comment on the diff of job job-1 (its changes against their base, shown on the board as ${DIFF_FILE}), lines 7-9 (job job-1):`,
  );
  expect(body[3]).toContain("find them in the changed files");
  expect(body.join("\n")).not.toContain(".planning/alphonse/jobs");
});

test("linesForSelection drops a trailing newline from the last line", () => {
  expect(linesForSelection(text, 0, 0)).toEqual([1, 1]);
  expect(linesForSelection(text, 0, 6)).toEqual([1, 1]);
  expect(linesForSelection(text, 0, 7)).toEqual([1, 2]);
  expect(linesForSelection(text, 12, 12)).toEqual([4, 4]);
});

const spec = [
  "# Spec",
  "",
  "A login page.",
  "",
  "## Section 5",
  "",
  "Paragraph 5 has **bold** and `code` and a [link](http://x.test).",
  "- item 5 a",
  "",
  "A paragraph that runs",
  "over two source lines.",
  "| a | b |",
].join("\n");

test("renderedLineText strips the markup the preview does not show", () => {
  expect(renderedLineText("## Section 5")).toBe("Section 5");
  expect(renderedLineText("> - [x] done **now**")).toBe("done now");
  expect(renderedLineText("see [the docs](http://x.test) and `snake_case`")).toBe(
    "see the docs and snake_case",
  );
  expect(renderedLineText("| a | b |")).toBe("a b");
});

test("findSourceLine maps preview text to its source line and never to a blank line", () => {
  expect(findSourceLine(spec, "Paragraph 5 has bold and code and a link.")).toBe(7);
  expect(findSourceLine(spec, "Section 5")).toBe(5);
  expect(findSourceLine(spec, "item 5 a")).toBe(8);
  expect(findSourceLine(spec, "A paragraph that runs over two source lines.")).toBe(10);
  expect(findSourceLine(spec, "a\tb")).toBe(12);
  expect(findSourceLine(spec, "nowhere in the file")).toBe(0);
  expect(findSourceLine(spec, "   ")).toBe(0);
  expect(findSourceLine(spec, "Section 5", 6)).toBe(0);
});

test("linesForPreviewText covers every source line of a preview selection", () => {
  expect(linesForPreviewText(spec, "Paragraph 5 has bold")).toEqual([7, 7]);
  expect(linesForPreviewText(spec, "Section 5\n\nParagraph 5 has bold and code\nitem 5 a")).toEqual(
    [5, 8],
  );
  expect(linesForPreviewText(spec, "A paragraph that runs over two source lines.")).toEqual([
    10, 11,
  ]);
  expect(linesForPreviewText(spec, "not in the file")).toBeNull();
});
