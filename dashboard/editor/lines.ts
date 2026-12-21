import { DIFF_FILE } from "@/editor/markup.ts";

const GUARDED_LINE_PATTERN = /^[A-Z]{3,}:.*$/gm;
const GUARDED_LINE_START_PATTERN = /^[A-Z]{3,}:/;
const WHITESPACE_RUN = /\s+/g;

export const MAX_QUOTE_LENGTH = 600;

export function guardedLines(text: string): string[] {
  return text.match(GUARDED_LINE_PATTERN) ?? [];
}

export function guardedLineNumbers(text: string): Set<number> {
  return new Set(
    text
      .split("\n")
      .flatMap((line, index) => (GUARDED_LINE_START_PATTERN.test(line) ? [index + 1] : [])),
  );
}

export function lineCount(text: string): number {
  return text.split("\n").length;
}

export function formatLineRange(firstLine: number, lastLine: number): string {
  return firstLine === lastLine ? `${firstLine}` : `${firstLine}-${lastLine}`;
}

export function lineStartOffset(text: string, lineNumber: number): number {
  let offset = 0;
  for (let line = 1; line < lineNumber; line++) {
    const newline = text.indexOf("\n", offset);
    if (newline < 0) {
      return text.length;
    }
    offset = newline + 1;
  }
  return offset;
}

export function lineEndOffset(text: string, lineNumber: number): number {
  const newline = text.indexOf("\n", lineStartOffset(text, lineNumber));
  return newline < 0 ? text.length : newline;
}

export function lineAtPosition(text: string, position: number): number {
  return text.slice(0, position).split("\n").length;
}

export function quoteForLines(text: string, firstLine: number, lastLine: number): string {
  return text
    .split("\n")
    .slice(firstLine - 1, lastLine)
    .join("\n");
}

export function squashQuote(quote: string): string {
  return quote.trim().replace(WHITESPACE_RUN, " ").slice(0, MAX_QUOTE_LENGTH);
}

// The quote is the anchor; the line range is a hint that can drift after an edit.
export function buildCommentText(
  jobId: string,
  fileName: string,
  [firstLine, lastLine]: [number, number],
  quotedText: string,
  noteText: string,
): string {
  const isDiff = fileName === DIFF_FILE;
  const target = isDiff
    ? `the diff of job ${jobId} (its changes against their base, shown on the board as ${DIFF_FILE})`
    : `.planning/alphonse/jobs/${jobId}/${fileName}`;
  const refind = isDiff
    ? "The quote is diff lines: find them in the changed files before acting, because the diff may have moved."
    : "Re-find the quoted text in the file before acting, because line numbers may have moved.";
  return [
    `Comment on ${target}, lines ${formatLineRange(firstLine, lastLine)} (job ${jobId}):`,
    `> ${quotedText}`,
    noteText,
    refind,
  ].join("\n");
}

export function linesForSelection(text: string, start: number, end: number): [number, number] {
  const last = end > start && text[end - 1] === "\n" ? end - 1 : end;
  return [lineAtPosition(text, start), lineAtPosition(text, last)];
}

const HEADING_MARK = /^\s*#{1,6}\s+/;
const QUOTE_MARKS = /^(\s*>)+\s?/;
const LIST_MARK = /^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/;
const LINK = /\[([^\]]*)\]\([^)]*\)/g;
const INLINE_MARKS = /[*`]/g;
const TABLE_PIPES = /\|/g;
const LINE_PREFIX_LENGTH = 40;

function squash(text: string): string {
  return text.replace(WHITESPACE_RUN, " ").trim();
}

export function renderedLineText(line: string): string {
  return squash(
    line
      .replace(HEADING_MARK, "")
      .replace(QUOTE_MARKS, "")
      .replace(LIST_MARK, "")
      .replace(LINK, "$1")
      .replace(INLINE_MARKS, "")
      .replace(TABLE_PIPES, " "),
  );
}

export function findSourceLine(text: string, previewText: string, fromLine = 1): number {
  const needle = renderedLineText(previewText);
  if (!needle) {
    return 0;
  }
  const lines = text.split("\n").map(renderedLineText);
  const candidates = lines.map((line, index) => ({ line, number: index + 1 }));
  const searched = candidates.filter(({ line, number }) => line && number >= fromLine);
  const holding = searched.find(({ line }) => line.includes(needle));
  const starting = searched.find(({ line }) => needle.includes(line.slice(0, LINE_PREFIX_LENGTH)));
  return holding?.number ?? starting?.number ?? 0;
}

export function linesForPreviewText(text: string, previewText: string): [number, number] | null {
  const parts = previewText
    .split("\n")
    .map((part) => part.trim())
    .filter(Boolean);
  const firstLine = findSourceLine(text, parts[0] ?? "");
  if (!firstLine) {
    return null;
  }
  const lastPart = parts.at(-1) ?? "";
  const lastLine =
    findSourceLine(text, lastPart.slice(-LINE_PREFIX_LENGTH), firstLine) || firstLine;
  return [firstLine, lastLine];
}
