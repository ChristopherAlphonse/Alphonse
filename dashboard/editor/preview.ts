import { lineStartOffset, MAX_QUOTE_LENGTH } from "/static/editor/lines.js";
import { closeCommentPane, openCommentPane } from "/static/editor/selection.js";
import type { EditorContext } from "/static/editor/types.js";
import { renderMarkdown } from "/static/lib/markdown.js";
import { enhanceMermaid } from "/static/mermaid.js";

const SCROLL_LEADER_MS = 100;
const CLICK_TEXT_LENGTH = 80;
const LINE_MATCH_LENGTH = 40;
const PREVIEW_DEBOUNCE_MS = 150;

function renderPreview({ els }: EditorContext): void {
  const page = renderMarkdown(els.textArea.value);
  void enhanceMermaid(page);
  els.previewPane.replaceChildren(page);
}

export function schedulePreview(ctx: EditorContext): void {
  window.clearTimeout(ctx.previewTimer);
  ctx.previewTimer = window.setTimeout(() => renderPreview(ctx), PREVIEW_DEBOUNCE_MS);
}

/** Setting one pane's scrollTop fires a scroll event on the other, so the first pane to move leads until it settles. */
function createScrollFollower(): (source: HTMLElement, target: HTMLElement) => void {
  let leader: HTMLElement | null = null;
  let leaderTimer = 0;
  return (source, target) => {
    if (leader !== null && leader !== source) {
      return; // this event is the echo of our own write to the other pane
    }
    leader = source;
    window.clearTimeout(leaderTimer);
    leaderTimer = window.setTimeout(() => (leader = null), SCROLL_LEADER_MS);
    const sourceRange = source.scrollHeight - source.clientHeight;
    const targetRange = target.scrollHeight - target.clientHeight;
    target.scrollTop = sourceRange > 0 ? (source.scrollTop / sourceRange) * targetRange : 0;
  };
}

export function wireScrollSync(ctx: EditorContext): void {
  const { textArea, previewPane, lineNumbers } = ctx.els;
  const follow = createScrollFollower();
  textArea.addEventListener("scroll", () => {
    lineNumbers.scrollTop = textArea.scrollTop;
    follow(textArea, previewPane);
    ctx.deps.persist();
  });
  previewPane.addEventListener("scroll", () => {
    follow(previewPane, textArea);
    ctx.deps.persist();
  });
}

function placeCaretAtClickedText(ctx: EditorContext, event: MouseEvent): void {
  const { textArea } = ctx.els;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const clickedText = target?.textContent.trim().slice(0, CLICK_TEXT_LENGTH) ?? "";
  if (!clickedText) {
    return;
  }
  const index = textArea.value
    .split("\n")
    .findIndex(
      (line) =>
        line.includes(clickedText) || clickedText.includes(line.trim().slice(0, LINE_MATCH_LENGTH)),
    );
  if (index >= 0) {
    const offset = lineStartOffset(textArea.value, index + 1);
    textArea.setSelectionRange(offset, offset);
  }
}

function selectedPreviewText(previewPane: HTMLElement): string {
  const selection = window.getSelection();
  const text = !selection || selection.isCollapsed ? "" : selection.toString().trim();
  const inside = (node: Node | null) => node != null && previewPane.contains(node);
  return selection && text && inside(selection.anchorNode) && inside(selection.focusNode)
    ? text
    : "";
}

export function wirePreviewSelection(ctx: EditorContext): void {
  const { previewPane, textArea, selectedQuote, selectedRangeLabel } = ctx.els;
  previewPane.addEventListener("click", (event) => {
    if (window.getSelection()?.isCollapsed) {
      closeCommentPane(ctx);
    }
    placeCaretAtClickedText(ctx, event);
    textArea.focus({ preventScroll: true });
  });
  previewPane.addEventListener("mouseup", () => {
    const captured = selectedPreviewText(previewPane);
    if (captured) {
      setTimeout(() => {
        selectedQuote.textContent = captured.slice(0, MAX_QUOTE_LENGTH);
        selectedRangeLabel.textContent = ctx.deps.fileName;
        openCommentPane(ctx);
      }, 0);
    }
  });
}
