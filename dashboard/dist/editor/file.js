// Generated from editor/file.ts by scripts/build-dashboard.ts. Do not edit.
import { createButton, createElement } from "/static/lib/dom.js";
import { guardedLines } from "/static/editor/lines.js";
import { schedulePreview } from "/static/editor/preview.js";
import { renderLineNumbers } from "/static/editor/selection.js";
const FILE_POLL_INTERVAL_MS = 3000;
export function isDirty(ctx) {
  return ctx.els.textArea.value !== ctx.savedText;
}
export function renderStatus(ctx, text = "") {
  const { statusLabel } = ctx.els;
  const dirty = isDirty(ctx);
  statusLabel.textContent = text || (dirty ? "Unsaved changes" : "Saved");
  statusLabel.classList.toggle("dirty", dirty);
  renderLineNumbers(ctx);
  if (dirty !== ctx.wasDirty) {
    ctx.wasDirty = dirty;
    ctx.deps.changed();
  }
}
export function showMessageBanner(ctx, text, ...actions) {
  ctx.els.banner.replaceChildren(createElement("span", "", text), ...actions);
  ctx.els.banner.hidden = false;
}
function replaceFileContents(ctx, snapshot) {
  ctx.els.textArea.value = snapshot.text;
  ctx.savedText = snapshot.text;
  ctx.base = snapshot.base;
  ctx.els.banner.hidden = true;
  ctx.visibleLineCount = 0;
  schedulePreview(ctx);
  renderStatus(ctx);
}
export async function saveFile(ctx) {
  const text = ctx.els.textArea.value;
  if (!isDirty(ctx) || ctx.saving) {
    return;
  }
  if (guardedLines(text).join(`
`) !== guardedLines(ctx.savedText).join(`
`)) {
    showMessageBanner(ctx, "Lines like STATUS: and VERDICT: steer the board. Put them back to save.");
    return;
  }
  ctx.saving = true;
  try {
    const result = await ctx.deps.save(text, ctx.base);
    if (!result.ok) {
      showMessageBanner(ctx, result.error);
      return;
    }
    ctx.savedText = text;
    ctx.base = result.base;
    ctx.els.banner.hidden = true;
    ctx.visibleLineCount = 0;
    renderStatus(ctx, "Saved");
  } finally {
    ctx.saving = false;
  }
}
function hasClosed(ctx) {
  return ctx.closed;
}
async function pollFile(ctx) {
  if (hasClosed(ctx)) {
    return;
  }
  const snapshot = await ctx.deps.load();
  if (hasClosed(ctx) || !snapshot || snapshot.base === ctx.base) {
    return;
  }
  if (isDirty(ctx)) {
    showMessageBanner(ctx, "The file changed on disk. Saving will be refused until you reload.", createButton("Reload and discard mine", "", () => replaceFileContents(ctx, snapshot)));
    return;
  }
  replaceFileContents(ctx, snapshot);
  renderStatus(ctx, "Updated by the agent");
}
export function startFilePoll(ctx) {
  ctx.pollTimer = window.setInterval(() => void pollFile(ctx), FILE_POLL_INTERVAL_MS);
}
export function closeEditor(ctx) {
  ctx.closed = true;
  window.clearTimeout(ctx.previewTimer);
  window.clearInterval(ctx.pollTimer);
  ctx.els.root.remove();
  ctx.els.fab.remove();
  ctx.deps.closed();
}
export function requestEditorClose(ctx) {
  if (!isDirty(ctx)) {
    closeEditor(ctx);
    return;
  }
  showMessageBanner(ctx, "You have unsaved changes.", createButton("Discard and close", "", () => closeEditor(ctx)), createButton("Keep editing", "", () => {
    ctx.els.banner.hidden = true;
  }));
}
