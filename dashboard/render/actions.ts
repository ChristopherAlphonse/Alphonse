import { refusalReason, request } from "@/store/payloads.ts";
import { pollBoard } from "@/store/poll.ts";
import { renderAll } from "@/render/canvas.ts";
import { setEdside } from "@/render/file.ts";
import { currentView, state } from "@/store/state.ts";

export const HTTP_BAD_REQUEST = 400;

export const HTTP_CONFLICT = 409;

export const HTTP_UNPROCESSABLE = 422;

export const STALE_BOARD_TEXT = "restart the board: its code changed since it started";

export const PAGE_CHANGED_TEXT = "page code changed: save your edits, then reload";

export async function postAction(action: string, body: Record<string, unknown>): Promise<void> {
  const boardId = state.activeBoardId;
  if (!boardId) {
    return;
  }
  state.actionRefusal = "";
  try {
    const response = await request(`/api/${boardId}/${action}`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const reason = await refusalReason(response);
      state.actionRefusal = `Refused: ${action} (${response.status})${reason ? `: ${reason}` : ""}`;
    }
  } catch {
    state.actionRefusal = "offline";
  }
  await pollBoard(boardId);
}

export function selectJob(jobId: string): void {
  currentView().openId = jobId;
  document.body.classList.add("with-panel");
  setEdside(false);
  renderAll();
}

export function closeJob(): void {
  currentView().openId = null;
  renderAll();
}
