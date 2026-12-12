const GUARDED_LINE_PATTERN = /^[A-Z]{3,}:.*$/gm;
const GUARDED_LINE_START_PATTERN = /^[A-Z]{3,}:/;
const WHITESPACE_RUN = /\s+/g;

export const MAX_QUOTE_LENGTH = 600;

export function guardedLines(text: string): string[] {
  return text.match(GUARDED_LINE_PATTERN) ?? [];
}

/** 1-based numbers of the lines that steer the board. */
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

/** The text sent to the agent. The quote is the anchor; the line range is a hint that can drift after an edit. */
export function buildCommentText(
  jobId: string,
  fileName: string,
  [firstLine, lastLine]: [number, number],
  quotedText: string,
  noteText: string,
): string {
  return [
    `Comment on .planning/alphonse/jobs/${jobId}/${fileName}, lines ${formatLineRange(firstLine, lastLine)} (job ${jobId}):`,
    `> ${quotedText}`,
    noteText,
    "Re-find the quoted text in the file before acting, because line numbers may have moved.",
  ].join("\n");
}
