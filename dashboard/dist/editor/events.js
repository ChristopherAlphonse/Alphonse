// Generated from editor/events.ts by scripts/build-dashboard.ts. Do not edit.
import { sendCommentToAgent } from "/static/editor/comments.js";
import { renderStatus, saveFile } from "/static/editor/file.js";
import { schedulePreview, wirePreviewSelection, wireScrollSync } from "/static/editor/preview.js";
import {
  closeCommentPane,
  handleLineClick,
  isCommentPaneClosed,
  openCommentPane,
  syncSelectionFromCaret
} from "/static/editor/selection.js";
const CARET_EVENTS = ["click", "keyup", "select"];
function wireTextArea(ctx) {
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
function wireKeys(ctx) {
  const { root, commentInput, textArea } = ctx.els;
  commentInput.addEventListener("input", () => ctx.deps.persist());
  commentInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      sendCommentToAgent(ctx);
    }
  });
  root.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "s") {
      event.preventDefault();
      saveFile(ctx);
    }
    if (event.key === "Escape" && !isCommentPaneClosed(ctx)) {
      event.preventDefault();
      closeCommentPane(ctx);
      textArea.focus({ preventScroll: true });
    }
  });
}
export function wireEvents(ctx) {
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
