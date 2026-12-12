import { isDirty } from "/static/editor/file.js";
import type { CommentThread, EditorContext, EditorState } from "/static/editor/types.js";
import { SIDE_OFF_CLASS } from "/static/editor/markup.js";
import { isRecord } from "/static/store/payloads.js";

const isLineNumber = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 1;
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function parseThread(raw: unknown): CommentThread | null {
  if (!isRecord(raw)) {
    return null;
  }
  const { firstLine, lastLine, quote, note, answer } = raw;
  if (
    !isLineNumber(firstLine) ||
    !isLineNumber(lastLine) ||
    typeof quote !== "string" ||
    typeof note !== "string" ||
    typeof answer !== "string"
  ) {
    return null;
  }
  return { firstLine, lastLine, quote, note, answer };
}

export function parseEditorState(raw: unknown): EditorState | null {
  if (!isRecord(raw)) {
    return null;
  }
  const { draft, hidden, lines, threads, unsaved, base, editorScroll, previewScroll } = raw;
  const [startLine, endLine] = Array.isArray(lines) ? lines : [];
  if (
    typeof draft !== "string" ||
    typeof hidden !== "boolean" ||
    !isLineNumber(startLine) ||
    !isLineNumber(endLine) ||
    !Array.isArray(threads) ||
    (unsaved !== null && typeof unsaved !== "string") ||
    typeof base !== "string" ||
    !isFiniteNumber(editorScroll) ||
    !isFiniteNumber(previewScroll)
  ) {
    return null;
  }
  return {
    draft,
    hidden,
    lines: [startLine, endLine],
    threads: threads.map(parseThread).filter((thread): thread is CommentThread => thread !== null),
    unsaved,
    base,
    editorScroll,
    previewScroll,
  };
}

export function currentState(ctx: EditorContext): EditorState {
  const { els, pendingScroll } = ctx;
  const [pendingEditorScroll, pendingPreviewScroll] = pendingScroll;
  return {
    draft: els.commentInput.value,
    hidden: els.root.classList.contains(SIDE_OFF_CLASS),
    lines: ctx.selectedLines,
    threads: ctx.threads,
    unsaved: isDirty(ctx) ? els.textArea.value : null,
    base: ctx.base,
    editorScroll: els.root.hidden ? pendingEditorScroll : els.textArea.scrollTop,
    previewScroll: els.root.hidden ? pendingPreviewScroll : els.previewPane.scrollTop,
  };
}

export function restoreState(ctx: EditorContext, saved: EditorState | null | undefined): void {
  if (!saved) {
    return;
  }
  const { els } = ctx;
  // Edits made against an older version of the file are dropped: saving them would be refused anyway.
  if (saved.unsaved !== null && saved.base === ctx.base) {
    els.textArea.value = saved.unsaved;
  }
  els.commentInput.value = saved.draft;
  els.root.classList.add(SIDE_OFF_CLASS);
  ctx.selectedLines = saved.lines;
  [ctx.anchorLine] = saved.lines;
  for (const thread of saved.threads) {
    ctx.threads.push({
      ...thread,
      answer: thread.answer || "No answer arrived before the page reloaded.",
    });
  }
  ctx.pendingScroll = [saved.editorScroll, saved.previewScroll];
}
