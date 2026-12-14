import { NO_ANSWER_AFTER_RELOAD } from "@/editor/markup.ts";
import type { CommentThread, EditorDependencies, EditorState } from "@/editor/types.ts";
import { isRecord } from "@/store/payloads.ts";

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

export function openingText({
  initial,
  text,
  base,
}: Pick<EditorDependencies, "initial" | "text" | "base">): string {
  return initial?.unsaved != null && initial.base === base ? initial.unsaved : text;
}

export function restoredThreads(saved: EditorState | null | undefined): CommentThread[] {
  return (saved?.threads ?? []).map((thread) => ({
    ...thread,
    answer: thread.answer || NO_ANSWER_AFTER_RELOAD,
  }));
}
