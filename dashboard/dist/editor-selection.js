// Generated from editor-selection.ts by scripts/build-dashboard.ts. Do not edit.
import { createLineButtons } from "/static/editor-dom.js";
import {
  formatLineRange,
  lineAtPosition,
  lineCount,
  lineEndOffset,
  lineStartOffset,
  quoteForLines
} from "/static/editor-lines.js";
import { SIDE_OFF_CLASS } from "/static/editor-markup.js";
export function isCommentPaneClosed({ els }) {
  return els.root.classList.contains(SIDE_OFF_CLASS);
}
export function openCommentPane(ctx) {
  if (!isCommentPaneClosed(ctx)) {
    return;
  }
  ctx.els.root.classList.remove(SIDE_OFF_CLASS);
  ctx.deps.persist();
}
export function closeCommentPane(ctx) {
  if (isCommentPaneClosed(ctx)) {
    return;
  }
  ctx.els.root.classList.add(SIDE_OFF_CLASS);
  ctx.deps.persist();
}
function hasCommentOnLine(ctx, lineNumber) {
  return ctx.threads.some((thread) => lineNumber >= thread.firstLine && lineNumber <= thread.lastLine);
}
export function renderLineNumbers(ctx) {
  const { els, selectedLines } = ctx;
  const currentLineCount = lineCount(els.textArea.value);
  if (currentLineCount !== ctx.visibleLineCount) {
    ctx.visibleLineCount = currentLineCount;
    els.lineNumbers.replaceChildren(...createLineButtons(els.textArea.value, ctx.savedText));
  }
  const [firstLine, lastLine] = selectedLines;
  for (const lineButton of els.lineNumbers.children) {
    const lineNumber = Number(lineButton instanceof HTMLElement ? lineButton.dataset["n"] : undefined);
    lineButton.classList.toggle("on", lineNumber >= firstLine && lineNumber <= lastLine);
    lineButton.classList.toggle("cmt", hasCommentOnLine(ctx, lineNumber));
  }
  els.selectedRangeLabel.textContent = `${ctx.deps.fileName}:${formatLineRange(firstLine, lastLine)}`;
  els.selectedQuote.textContent = quoteForLines(els.textArea.value, firstLine, lastLine);
  ctx.deps.persist();
}
export function selectLineRange(ctx, firstLine, lastLine, focus) {
  const { textArea } = ctx.els;
  ctx.selectedLines = [Math.min(firstLine, lastLine), Math.max(firstLine, lastLine)];
  if (focus) {
    const [selectedStart, selectedEnd] = ctx.selectedLines;
    textArea.setSelectionRange(lineStartOffset(textArea.value, selectedStart), lineEndOffset(textArea.value, selectedEnd));
    textArea.focus({ preventScroll: true });
    openCommentPane(ctx);
  }
  renderLineNumbers(ctx);
}
export function syncSelectionFromCaret(ctx) {
  const { textArea } = ctx.els;
  const start = textArea.selectionStart;
  const end = textArea.selectionEnd;
  const last = end > start && textArea.value[end - 1] === `
` ? end - 1 : end;
  ctx.selectedLines = [
    lineAtPosition(textArea.value, start),
    lineAtPosition(textArea.value, last)
  ];
  [ctx.anchorLine] = ctx.selectedLines;
  if (start !== end) {
    openCommentPane(ctx);
  }
  renderLineNumbers(ctx);
}
export function handleLineClick(ctx, event) {
  const lineNumber = Number((event.target instanceof HTMLElement ? event.target.dataset["n"] : undefined) ?? 0);
  if (!lineNumber) {
    return;
  }
  selectLineRange(ctx, event.shiftKey ? ctx.anchorLine : lineNumber, lineNumber, true);
  if (!event.shiftKey) {
    ctx.anchorLine = lineNumber;
  }
}
