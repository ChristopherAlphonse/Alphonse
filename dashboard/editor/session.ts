import { renderThreads, sendCommentToAgent } from "@/editor/comments.ts";
import { buildEditorElements, buildHeader } from "@/editor/dom.ts";
import { wireEvents } from "@/editor/events.ts";
import {
  isDirty,
  renderStatus,
  requestEditorClose,
  saveFile,
  startFilePoll,
} from "@/editor/file.ts";
import { schedulePreview } from "@/editor/preview.ts";
import { selectLineRange } from "@/editor/selection.ts";
import { currentState, restoreState } from "@/editor/state.ts";
import type { EditorContext, EditorDependencies, EditorHandle } from "@/editor/types.ts";
import { createButton } from "@/lib/dom.ts";

function createContext(deps: EditorDependencies): EditorContext {
  const ctx: EditorContext = {
    deps,
    els: buildEditorElements(deps, () => void sendCommentToAgent(ctx)),
    actionButton: createButton("", "go"),
    threads: [],
    base: deps.base,
    savedText: deps.text,
    selectedLines: [1, 1],
    anchorLine: 1,
    visibleLineCount: 0,
    wasDirty: false,
    closed: false,
    saving: false,
    previewTimer: 0,
    pollTimer: 0,
    pendingScroll: [0, 0],
  };
  return ctx;
}

function refreshAction({ deps, actionButton }: EditorContext): void {
  const pending = deps.action?.() ?? null;
  actionButton.hidden = pending === null;
  actionButton.textContent = pending?.label ?? "";
  actionButton.onclick = pending ? () => void pending.run() : null;
}

function showEditor(ctx: EditorContext): void {
  const { root, textArea, previewPane } = ctx.els;
  const [editorScroll, previewScroll] = ctx.pendingScroll;
  root.hidden = false;
  textArea.scrollTop = editorScroll;
  previewPane.scrollTop = previewScroll;
  textArea.focus({ preventScroll: true });
}

function createHandle(ctx: EditorContext): EditorHandle {
  return {
    root: ctx.els.root,
    dirty: () => isDirty(ctx),
    state: () => currentState(ctx),
    requestClose: () => requestEditorClose(ctx),
    refresh: () => refreshAction(ctx),
    hide: () => {
      ctx.els.root.hidden = true;
    },
    show: () => showEditor(ctx),
  };
}

export function openEditor(deps: EditorDependencies): EditorHandle {
  const ctx = createContext(deps);
  const { els } = ctx;
  restoreState(ctx, deps.initial);
  if (deps.initial) {
    renderThreads(ctx);
  }
  els.root.prepend(
    buildHeader(
      deps,
      els.statusLabel,
      ctx.actionButton,
      () => void saveFile(ctx),
      () => requestEditorClose(ctx),
    ),
  );
  refreshAction(ctx);
  wireEvents(ctx);
  startFilePoll(ctx);
  els.root.append(els.fab);
  document.body.append(els.root);
  schedulePreview(ctx);
  renderStatus(ctx);
  selectLineRange(ctx, ...ctx.selectedLines, false);
  return createHandle(ctx);
}
