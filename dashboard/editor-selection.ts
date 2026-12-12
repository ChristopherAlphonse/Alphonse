import { createLineButtons } from "/static/editor-dom.js";
import {
  formatLineRange,
  lineAtPosition,
  lineCount,
  lineEndOffset,
  lineStartOffset,
  quoteForLines,
} from "/static/editor-lines.js";
import { SIDE_OFF_CLASS } from "/static/editor-markup.js";
import type { EditorContext } from "/static/editor-types.js";

export function isCommentPaneClosed({ els }: EditorContext): boolean {
  return els.root.classList.contains(SIDE_OFF_CLASS);
}

export function openCommentPane(ctx: EditorContext): void {
  if (!isCommentPaneClosed(ctx)) {
    return;
  }
  ctx.els.root.classList.remove(SIDE_OFF_CLASS);
  ctx.deps.persist();
}

export function closeCommentPane(ctx: EditorContext): void {
  if (isCommentPaneClosed(ctx)) {
    return;
  }
  ctx.els.root.classList.add(SIDE_OFF_CLASS);
  ctx.deps.persist();
}

function hasCommentOnLine(ctx: EditorContext, lineNumber: number): boolean {
  return ctx.threads.some(
    (thread) => lineNumber >= thread.firstLine && lineNumber <= thread.lastLine,
  );
}

export function renderLineNumbers(ctx: EditorContext): void {
  const { els, selectedLines } = ctx;
  const currentLineCount = lineCount(els.textArea.value);
  if (currentLineCount !== ctx.visibleLineCount) {
    ctx.visibleLineCount = currentLineCount;
    els.lineNumbers.replaceChildren(...createLineButtons(els.textArea.value, ctx.savedText));
  }
  const [firstLine, lastLine] = selectedLines;
  for (const lineButton of els.lineNumbers.children) {
    const lineNumber = Number(
      lineButton instanceof HTMLElement ? lineButton.dataset["n"] : undefined,
    );
    lineButton.classList.toggle("on", lineNumber >= firstLine && lineNumber <= lastLine);
    lineButton.classList.toggle("cmt", hasCommentOnLine(ctx, lineNumber));
  }
  els.selectedRangeLabel.textContent = `${ctx.deps.fileName}:${formatLineRange(firstLine, lastLine)}`;
  els.selectedQuote.textContent = quoteForLines(els.textArea.value, firstLine, lastLine);
  ctx.deps.persist();
}

export function selectLineRange(
  ctx: EditorContext,
  firstLine: number,
  lastLine: number,
  focus: boolean,
): void {
  const { textArea } = ctx.els;
  ctx.selectedLines = [Math.min(firstLine, lastLine), Math.max(firstLine, lastLine)];
  if (focus) {
    const [selectedStart, selectedEnd] = ctx.selectedLines;
    textArea.setSelectionRange(
      lineStartOffset(textArea.value, selectedStart),
      lineEndOffset(textArea.value, selectedEnd),
    );
    textArea.focus({ preventScroll: true });
    openCommentPane(ctx);
  }
  renderLineNumbers(ctx);
}

export function syncSelectionFromCaret(ctx: EditorContext): void {
  const { textArea } = ctx.els;
  const start = textArea.selectionStart;
  const end = textArea.selectionEnd;
  const last = end > start && textArea.value[end - 1] === "\n" ? end - 1 : end;
  ctx.selectedLines = [
    lineAtPosition(textArea.value, start),
    lineAtPosition(textArea.value, last),
  ];
  [ctx.anchorLine] = ctx.selectedLines;
  if (start !== end) {
    openCommentPane(ctx);
  }
  renderLineNumbers(ctx);
}

export function handleLineClick(ctx: EditorContext, event: MouseEvent): void {
  const lineNumber = Number(
    (event.target instanceof HTMLElement ? event.target.dataset["n"] : undefined) ?? 0,
  );
  if (!lineNumber) {
    return;
  }
  selectLineRange(ctx, event.shiftKey ? ctx.anchorLine : lineNumber, lineNumber, true);
  if (!event.shiftKey) {
    ctx.anchorLine = lineNumber;
  }
}
