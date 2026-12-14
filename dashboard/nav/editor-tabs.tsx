import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { closeEditorTab, MIDDLE_BUTTON } from "@/nav/close-tab.ts";
import { focusEditor } from "@/render/nav.ts";
import { type TabbedEditor, useBoardState } from "@/store/state.ts";

function preventMiddleButtonAutoscroll(event: MouseEvent) {
  if (event.button === MIDDLE_BUTTON) {
    event.preventDefault();
  }
}

function useScrollIntoStripWhenActive(active: boolean) {
  const tabRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (active) {
      tabRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [active]);
  return tabRef;
}

function useHideInactiveEditors(
  editorsByKey: Map<string, TabbedEditor>,
  activeEditorKey: string | null,
) {
  useLayoutEffect(() => {
    for (const [key, handle] of editorsByKey) {
      if (key !== activeEditorKey) {
        handle.hide();
      }
    }
  });
}

function EditorTab({
  editorKey,
  handle,
  active,
}: {
  editorKey: string;
  handle: TabbedEditor;
  active: boolean;
}) {
  const tabRef = useScrollIntoStripWhenActive(active);
  const close = () => closeEditorTab(handle, () => focusEditor(editorKey));
  const activateOnEnterOrSpace = (event: KeyboardEvent) => {
    if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      focusEditor(editorKey);
    }
  };
  return (
    <div
      ref={tabRef}
      className={`btab etab${active ? " on" : ""}`}
      title={`Editing ${handle.fileName}`}
      role="tab"
      aria-selected={active}
      tabIndex={0}
      onClick={() => focusEditor(editorKey)}
      onKeyDown={activateOnEnterOrSpace}
      onMouseDown={preventMiddleButtonAutoscroll}
      onAuxClick={(event) => {
        if (event.button === MIDDLE_BUTTON) {
          event.preventDefault();
          close();
        }
      }}
    >
      <span className="ename">{handle.fileName}</span>
      {handle.dirty() && <span className="edot" />}
      <button
        type="button"
        className="tabx"
        aria-label={`Close ${handle.fileName}`}
        onClick={(event) => {
          event.stopPropagation();
          close();
        }}
      >
        ×
      </button>
    </div>
  );
}

export function EditorTabs() {
  const app = useBoardState();
  useHideInactiveEditors(app.editorsByKey, app.activeEditorKey);
  return [...app.editorsByKey].map(([key, handle]) => (
    <EditorTab key={key} editorKey={key} handle={handle} active={key === app.activeEditorKey} />
  ));
}
