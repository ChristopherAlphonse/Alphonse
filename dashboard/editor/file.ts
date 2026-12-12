import { createButton, createElement } from "/static/lib/dom.js";
import { guardedLines } from "/static/editor/lines.js";
import { schedulePreview } from "/static/editor/preview.js";
import { renderLineNumbers } from "/static/editor/selection.js";
import type { EditorContext, Snapshot } from "/static/editor/types.js";

const FILE_POLL_INTERVAL_MS = 3000;

export function isDirty(ctx: EditorContext): boolean {
  return ctx.els.textArea.value !== ctx.savedText;
}

export function renderStatus(ctx: EditorContext, text = ""): void {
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

export function showMessageBanner(
  ctx: EditorContext,
  text: string,
  ...actions: HTMLButtonElement[]
): void {
  ctx.els.banner.replaceChildren(createElement("span", "", text), ...actions);
  ctx.els.banner.hidden = false;
}

function replaceFileContents(ctx: EditorContext, snapshot: Snapshot): void {
  ctx.els.textArea.value = snapshot.text;
  ctx.savedText = snapshot.text;
  ctx.base = snapshot.base;
  ctx.els.banner.hidden = true;
  ctx.visibleLineCount = 0;
  schedulePreview(ctx);
  renderStatus(ctx);
}

export async function saveFile(ctx: EditorContext): Promise<void> {
  const text = ctx.els.textArea.value;
  if (!isDirty(ctx) || ctx.saving) {
    return; // a second save against the same base would be refused as a conflict
  }
  if (guardedLines(text).join("\n") !== guardedLines(ctx.savedText).join("\n")) {
    showMessageBanner(
      ctx,
      "Lines like STATUS: and VERDICT: steer the board. Put them back to save.",
    );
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

function hasClosed(ctx: EditorContext): boolean {
  return ctx.closed; // read through a function: the flag can flip while pollFile awaits
}

async function pollFile(ctx: EditorContext): Promise<void> {
  if (hasClosed(ctx)) {
    return;
  }
  const snapshot = await ctx.deps.load();
  if (hasClosed(ctx) || !snapshot || snapshot.base === ctx.base) {
    return;
  }
  if (isDirty(ctx)) {
    showMessageBanner(
      ctx,
      "The file changed on disk. Saving will be refused until you reload.",
      createButton("Reload and discard mine", "", () => replaceFileContents(ctx, snapshot)),
    );
    return;
  }
  replaceFileContents(ctx, snapshot);
  renderStatus(ctx, "Updated by the agent");
}

export function startFilePoll(ctx: EditorContext): void {
  ctx.pollTimer = window.setInterval(() => void pollFile(ctx), FILE_POLL_INTERVAL_MS);
}

export function closeEditor(ctx: EditorContext): void {
  ctx.closed = true;
  window.clearTimeout(ctx.previewTimer);
  window.clearInterval(ctx.pollTimer);
  ctx.els.root.remove();
  ctx.els.fab.remove();
  ctx.deps.closed();
}

export function requestEditorClose(ctx: EditorContext): void {
  if (!isDirty(ctx)) {
    closeEditor(ctx);
    return;
  }
  showMessageBanner(
    ctx,
    "You have unsaved changes.",
    createButton("Discard and close", "", () => closeEditor(ctx)),
    createButton("Keep editing", "", () => {
      ctx.els.banner.hidden = true;
    }),
  );
}
