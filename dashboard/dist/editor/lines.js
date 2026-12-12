// Generated from editor/lines.ts by scripts/build-dashboard.ts. Do not edit.
const GUARDED_LINE_PATTERN = /^[A-Z]{3,}:.*$/gm;
const GUARDED_LINE_START_PATTERN = /^[A-Z]{3,}:/;
const WHITESPACE_RUN = /\s+/g;
export const MAX_QUOTE_LENGTH = 600;
export function guardedLines(text) {
  return text.match(GUARDED_LINE_PATTERN) ?? [];
}
export function guardedLineNumbers(text) {
  return new Set(text.split(`
`).flatMap((line, index) => GUARDED_LINE_START_PATTERN.test(line) ? [index + 1] : []));
}
export function lineCount(text) {
  return text.split(`
`).length;
}
export function formatLineRange(firstLine, lastLine) {
  return firstLine === lastLine ? `${firstLine}` : `${firstLine}-${lastLine}`;
}
export function lineStartOffset(text, lineNumber) {
  let offset = 0;
  for (let line = 1;line < lineNumber; line++) {
    const newline = text.indexOf(`
`, offset);
    if (newline < 0) {
      return text.length;
    }
    offset = newline + 1;
  }
  return offset;
}
export function lineEndOffset(text, lineNumber) {
  const newline = text.indexOf(`
`, lineStartOffset(text, lineNumber));
  return newline < 0 ? text.length : newline;
}
export function lineAtPosition(text, position) {
  return text.slice(0, position).split(`
`).length;
}
export function quoteForLines(text, firstLine, lastLine) {
  return text.split(`
`).slice(firstLine - 1, lastLine).join(`
`);
}
export function squashQuote(quote) {
  return quote.trim().replace(WHITESPACE_RUN, " ").slice(0, MAX_QUOTE_LENGTH);
}
export function buildCommentText(jobId, fileName, [firstLine, lastLine], quotedText, noteText) {
  return [
    `Comment on .planning/alphonse/jobs/${jobId}/${fileName}, lines ${formatLineRange(firstLine, lastLine)} (job ${jobId}):`,
    `> ${quotedText}`,
    noteText,
    "Re-find the quoted text in the file before acting, because line numbers may have moved."
  ].join(`
`);
}
