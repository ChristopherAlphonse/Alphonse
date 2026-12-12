import { requestAnswer } from "/static/ask/transport.js";
import { requireElement } from "/static/lib/dom.js";
import { openEditor } from "/static/editor/session.js";
import { request } from "/static/store/payloads.js";
import { persistEditors, saveLayout, type StoredEditor } from "/static/store/storage.js";
import { currentView, editorKeyFor, state } from "/static/store/state.js";
import {
  HTTP_BAD_REQUEST,
  HTTP_CONFLICT,
  HTTP_UNPROCESSABLE,
  postAction,
} from "/static/render/actions.js";
import { renderAll } from "/static/render/canvas.js";
import { focusEditor, renderTabs } from "/static/render/nav.js";

type FileRead = { text: string; base: string };

async function readFileSnapshot(
  boardId: string,
  jobId: string,
  fileName: string,
): Promise<FileRead | null> {
  try {
    const response = await request(
      `/api/${boardId}/file?job=${encodeURIComponent(jobId)}&name=${encodeURIComponent(fileName)}`,
    );
    return response.ok
      ? {
          text: await response.text(),
          base: response.headers.get("X-Base") ?? "",
        }
      : null;
  } catch {
    return null;
  }
}

const SAVE_ERROR_MESSAGES: Record<number, string> = {
  [HTTP_CONFLICT]: "The file changed on disk after you opened it. Reload, then edit again.",
  [HTTP_UNPROCESSABLE]:
    "Lines like STATUS: and VERDICT: steer the board. They cannot be edited here.",
  [HTTP_BAD_REQUEST]: "That edit was refused.",
};

export async function openFileEditor(fileName: string, target?: StoredEditor): Promise<void> {
  const boardView = currentView();
  if (!target && !boardView.openId) {
    return;
  }
  const boardId = target?.boardId ?? boardView.definition.id;
  const jobId = target?.jobId ?? boardView.openId ?? "";
  const key = editorKeyFor(boardId, jobId, fileName);
  if (state.editorsByKey.has(key)) {
    focusEditor(key);
    return;
  }
  const snapshot = await readFileSnapshot(boardId, jobId, fileName);
  if (!snapshot || state.editorsByKey.has(key)) {
    return; // a second click on the same file opened it while this one was reading
  }
  const editorHandle = openEditor({
    jobId,
    fileName,
    ...snapshot,
    initial: target?.state ?? null,
    persist: persistEditors,
    load: () => readFileSnapshot(boardId, jobId, fileName),
    save: async (text, base) => {
      try {
        const response = await request(`/api/${boardId}/save`, {
          method: "POST",
          body: JSON.stringify({ id: jobId, name: fileName, base, text }),
        });
        if (!response.ok) {
          return {
            ok: false,
            error: SAVE_ERROR_MESSAGES[response.status] ?? `Refused (${response.status}).`,
          };
        }
        const reloaded = await readFileSnapshot(boardId, jobId, fileName);
        return { ok: true, base: reloaded?.base ?? "" };
      } catch {
        return { ok: false, error: "offline" };
      }
    },
    comment: (text) => requestAnswer(text),
    action: () => {
      const view = state.viewsByBoardId.get(boardId);
      const job = view?.jobs.find((candidate) => candidate.id === jobId);
      if (!view || !job?.needs) {
        return null;
      }
      return {
        label: job.needs.action,
        run: () => postAction(view.definition.humanActionPath(job), { id: job.id }),
      };
    },
    back: () => {
      state.activeEditorKey = null;
      persistEditors();
      renderAll();
    },
    changed: renderTabs,
    closed: () => {
      state.editorsByKey.delete(key);
      if (state.activeEditorKey === key) {
        state.activeEditorKey = null;
      }
      persistEditors();
      renderAll();
    },
  });
  state.editorsByKey.set(key, { ...editorHandle, fileName, boardId, jobId });
  if (!target) {
    focusEditor(key);
  }
  persistEditors();
}

// The editor covers the board, so a board control first takes you back to the board.
export function leaveEditorIfOpen(): boolean {
  if (!state.activeEditorKey) {
    return false;
  }
  state.activeEditorKey = null;
  renderAll();
  return true;
}

export function setEdside(collapsed: boolean): void {
  document.body.classList.toggle("edside", collapsed);
  const handle = requireElement("edside-toggle");
  handle.setAttribute("aria-expanded", String(!collapsed));
  handle.title = collapsed ? "Show panel" : "Collapse panel";
  requireElement("panel").inert = collapsed;
  saveLayout();
}
