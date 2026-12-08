import { parseEditorState, type EditorState } from "/static/editor.js";
import { isRecord, isStringArray } from "/static/payloads.js";
import { state } from "/static/state.js";

const PERSIST_DEBOUNCE_MS = 250;
const LAYOUT_STORAGE_KEY = "alphonse.board";

// The persisted keys stay terse so a layout saved by an older page still loads.
interface StoredLayout {
  order: string[];
  openTabs: string[];
  active: string;
  sideCollapsed: boolean;
  // absent in layouts saved by an older page
  edside?: boolean;
}

export function saveLayout(): void {
  const layout: StoredLayout = {
    order: state.boardOrder,
    openTabs: state.openBoardIds,
    active: state.activeBoardId ?? "",
    sideCollapsed: state.sidebarCollapsed,
    edside: document.body.classList.contains("edside"),
  };
  try {
    localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  } catch (err) {
    console.log("layout not saved", err);
  }
}

// Open editors survive a reload: which files, which one is showing, and each one's draft comment, threads and scroll.
const EDITORS_STORAGE_KEY = "alphonse.editors";
export interface StoredEditor {
  boardId: string;
  jobId: string;
  fileName: string;
  state: EditorState;
}
interface StoredEditors {
  open: StoredEditor[];
  active: string | null;
}
let persistTimer = 0;

export function persistEditors(): void {
  window.clearTimeout(persistTimer);
  persistTimer = window.setTimeout(writeEditors, PERSIST_DEBOUNCE_MS);
}

function writeEditors(): void {
  const stored: StoredEditors = {
    open: [...state.editorsByKey.values()].map((editor) => ({
      boardId: editor.boardId,
      jobId: editor.jobId,
      fileName: editor.fileName,
      state: editor.state(),
    })),
    active: state.activeEditorKey,
  };
  try {
    localStorage.setItem(EDITORS_STORAGE_KEY, JSON.stringify(stored));
  } catch (err) {
    console.log("open editors not saved", err);
  }
}

function parseStoredEditor(item: unknown): StoredEditor | null {
  if (!isRecord(item)) {
    return null;
  }
  const { boardId, jobId, fileName } = item;
  const editorState = parseEditorState(item["state"]);
  if (
    typeof boardId !== "string" ||
    typeof jobId !== "string" ||
    typeof fileName !== "string" ||
    editorState === null
  ) {
    return null;
  }
  return { boardId, jobId, fileName, state: editorState };
}

export function readEditors(): StoredEditors {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(EDITORS_STORAGE_KEY) ?? "null");
    if (isRecord(raw) && Array.isArray(raw["open"])) {
      const active = raw["active"];
      return {
        open: raw["open"]
          .map(parseStoredEditor)
          .filter((editor): editor is StoredEditor => editor !== null),
        active: typeof active === "string" ? active : null,
      };
    }
  } catch (err) {
    console.log("saved editors unreadable", err);
  }
  return { open: [], active: null };
}

window.addEventListener("pagehide", writeEditors);

export function restoreLayout(): StoredLayout | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LAYOUT_STORAGE_KEY) ?? "null");
    if (
      !isRecord(raw) ||
      !isStringArray(raw["order"]) ||
      !isStringArray(raw["openTabs"]) ||
      typeof raw["active"] !== "string" ||
      typeof raw["sideCollapsed"] !== "boolean"
    ) {
      return null;
    }
    return {
      order: raw["order"],
      openTabs: raw["openTabs"],
      active: raw["active"],
      sideCollapsed: raw["sideCollapsed"],
      ...(typeof raw["edside"] === "boolean" ? { edside: raw["edside"] } : {}),
    };
  } catch {
    return null;
  }
}
