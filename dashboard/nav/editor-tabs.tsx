import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { Icon } from "@/components/icon.tsx";
import { closeEditorTab, MIDDLE_BUTTON } from "@/nav/close-tab.ts";
import { type FileKind, fileKind, sharedFileNames } from "@/nav/tab-label.ts";
import { focusEditor } from "@/render/nav.ts";
import { state, type TabbedEditor, useBoardState } from "@/store/state.ts";

const PAGE = "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z";
const FOLD = "M14 3v5h5";
const FILE_ICONS: Record<FileKind, string[]> = {
  md: [PAGE, FOLD, "M8.5 17v-4l1.75 2 1.75-2v4", "M14.5 13v4", "M13.25 15.75 14.5 17l1.25-1.25"],
  diff: [PAGE, FOLD, "M12 10v5", "M9.5 12.5h5", "M9.5 17.5h5"],
  file: [PAGE, FOLD, "M9 13h6", "M9 17h6"],
};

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
  showJob,
}: {
  editorKey: string;
  handle: TabbedEditor;
  active: boolean;
  showJob: boolean;
}) {
  const tabRef = useScrollIntoStripWhenActive(active);
  const dirty = handle.dirty();
  const kind = fileKind(handle.fileName);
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
      <Icon paths={FILE_ICONS[kind]} className={`eicon ${kind}`} />
      <span className="ename">{handle.fileName}</span>
      {showJob && <span className="ejob">{handle.jobId}</span>}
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
  const editors = [...app.editorsByKey];
  const shared = sharedFileNames(editors.map(([, handle]) => handle.fileName));
  return editors.map(([key, handle]) => (
    <EditorTab
      key={key}
      editorKey={key}
      handle={handle}
      active={key === app.activeEditorKey}
      showJob={shared.has(handle.fileName)}
    />
  ));
}
