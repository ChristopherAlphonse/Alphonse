import { createElement, createRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { Editor } from "@/editor/editor.tsx";
import { SIDE_OFF_CLASS } from "@/editor/markup.ts";
import type { EditorApi, EditorDependencies, EditorHandle } from "@/editor/types.ts";

export function openEditor(deps: EditorDependencies): EditorHandle {
  const container = document.createElement("div");
  container.className = `ed ${SIDE_OFF_CLASS}`;
  container.hidden = true;
  document.body.append(container);
  const root = createRoot(container);
  const api = createRef<EditorApi>();
  const close = () => {
    root.unmount();
    container.remove();
    deps.closed();
  };
  flushSync(() =>
    root.render(createElement(Editor, { deps, container, onClose: close, ref: api })),
  );
  const editor = (): EditorApi => {
    if (!api.current) {
      throw new Error(`the editor for ${deps.fileName} is closed`);
    }
    return api.current;
  };
  return {
    root: container,
    dirty: () => api.current?.dirty() ?? false,
    state: () => editor().state(),
    requestClose: () => api.current?.requestClose(),
    refresh: () => api.current?.refresh(),
    hide: () => api.current?.hide(),
    show: () => api.current?.show(),
  };
}
