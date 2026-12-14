import { formatRoute, isNewPlace, parseRoute, type Route } from "@/lib/route-format.ts";
import { isOpen, onPopoverChange, popovers } from "@/lib/popovers.ts";
import { renderAll } from "@/render/canvas.ts";
import { openFileEditor } from "@/render/file.ts";
import { focusEditor } from "@/render/nav.ts";
import { editorKeyFor, onStateChange, state } from "@/store/state.ts";

let applying = false;

function currentRoute(): Route {
  const boardView = state.activeBoardId ? state.viewsByBoardId.get(state.activeBoardId) : undefined;
  const editor = state.activeEditorKey ? state.editorsByKey.get(state.activeEditorKey) : undefined;
  return {
    board: state.activeBoardId ?? "",
    job: editor?.jobId ?? boardView?.openId ?? "",
    file: editor?.fileName ?? "",
    filter: boardView?.filter ?? "all",
    sessions: isOpen("runs"),
  };
}

function record(): void {
  if (applying) {
    return;
  }
  const next = currentRoute();
  const hash = formatRoute(next);
  if (!hash || hash === location.hash) {
    return;
  }
  if (isNewPlace(parseRoute(location.hash), next)) {
    history.pushState(null, "", hash);
  } else {
    history.replaceState(null, "", hash);
  }
}

async function apply(route: Route): Promise<void> {
  const boardView = state.viewsByBoardId.get(route.board);
  if (!boardView) {
    record();
    return;
  }
  applying = true;
  try {
    state.activeBoardId = route.board;
    boardView.filter = route.filter;
    const job = boardView.jobs.find((candidate) => candidate.id === route.job);
    boardView.openId = job ? job.id : null;
    if (job) {
      document.body.classList.add("with-panel");
    }
    popovers.showRuns(route.sessions);
    const key = job && route.file ? editorKeyFor(route.board, job.id, route.file) : null;
    if (key && state.editorsByKey.has(key)) {
      focusEditor(key);
    } else if (key) {
      state.activeEditorKey = null;
      await openFileEditor(route.file);
    } else {
      state.activeEditorKey = null;
    }
    renderAll();
  } finally {
    applying = false;
  }
  record();
}

export async function installRouting(): Promise<void> {
  window.addEventListener("popstate", () => void apply(parseRoute(location.hash)));
  onStateChange(record);
  onPopoverChange(record);
  if (location.hash) {
    await apply(parseRoute(location.hash));
  } else {
    history.replaceState(null, "", formatRoute(currentRoute()));
  }
}
