import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { closeEditorTab, MIDDLE_BUTTON } from "@/nav/close-tab.ts";
import { focusEditor } from "@/render/nav.ts";
import { state, type TabbedEditor, useBoardState } from "@/store/state.ts";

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

function useMarkBodyWhileFilesAreOpen(openCount: number, editing: boolean) {
  useLayoutEffect(() => {
    document.body.classList.toggle("has-files", openCount > 0);
    document.body.classList.toggle("editing", editing);
  }, [openCount, editing]);
}

function jobTitle(handle: TabbedEditor): string {
  return (
    state.viewsByBoardId.get(handle.boardId)?.jobs.find((job) => job.id === handle.jobId)?.title ??
    handle.jobId
  );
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
  const dirty = handle.dirty();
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
      className={`etab${active ? " on" : ""}${dirty ? " dirty" : ""}`}
      title={jobTitle(handle)}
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
      <span className="ejob">{handle.jobId}</span>
      <span className="esep" aria-hidden="true">
        ·
      </span>
      <span className="ename">{handle.fileName}</span>
      {dirty && <span className="edot" title="Unsaved changes" />}
      <button
        type="button"
        className="tabx"
        aria-label={`Close ${handle.jobId} ${handle.fileName}`}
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
  useMarkBodyWhileFilesAreOpen(app.editorsByKey.size, app.activeEditorKey !== null);
  return [...app.editorsByKey].map(([key, handle]) => (
    <EditorTab key={key} editorKey={key} handle={handle} active={key === app.activeEditorKey} />
  ));
}
