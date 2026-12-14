import { sendCommentToAgent } from "@/editor/comments.ts";
import { renderStatus, saveFile } from "@/editor/file.ts";
import { schedulePreview, wirePreviewSelection, wireScrollSync } from "@/editor/preview.ts";
import {
  closeCommentPane,
  handleLineClick,
  isCommentPaneClosed,
  openCommentPane,
  syncSelectionFromCaret,
} from "@/editor/selection.ts";
import type { EditorContext } from "@/editor/types.ts";

const CARET_EVENTS = ["click", "keyup", "select"];

function wireTextArea(ctx: EditorContext): void {
  const { textArea } = ctx.els;
  textArea.addEventListener("input", () => {
    syncSelectionFromCaret(ctx);
    renderStatus(ctx);
    schedulePreview(ctx);
  });
  for (const eventName of CARET_EVENTS) {
    textArea.addEventListener(eventName, () => syncSelectionFromCaret(ctx));
  }
}

function wireKeys(ctx: EditorContext): void {
  const { root, commentInput, textArea } = ctx.els;
  commentInput.addEventListener("input", () => ctx.deps.persist());
  commentInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      void sendCommentToAgent(ctx);
    }
  });
  root.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "s") {
      event.preventDefault();
      void saveFile(ctx);
    }
    if (event.key === "Escape" && !isCommentPaneClosed(ctx)) {
      event.preventDefault();
      closeCommentPane(ctx);
      textArea.focus({ preventScroll: true });
    }
  });
}

export function wireEvents(ctx: EditorContext): void {
  wireTextArea(ctx);
  wireScrollSync(ctx);
  wirePreviewSelection(ctx);
  wireKeys(ctx);
  ctx.els.lineNumbers.addEventListener("click", (event) => handleLineClick(ctx, event));
  ctx.els.fab.onclick = () => {
    if (isCommentPaneClosed(ctx)) {
      openCommentPane(ctx);
    } else {
      closeCommentPane(ctx);
    }
  };
}
