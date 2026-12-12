// Generated from render/actions.ts by scripts/build-dashboard.ts. Do not edit.
import { refusalReason, request } from "/static/store/payloads.js";
import { pollBoard } from "/static/store/poll.js";
import { state } from "/static/store/state.js";
export const HTTP_BAD_REQUEST = 400;
export const HTTP_CONFLICT = 409;
export const HTTP_UNPROCESSABLE = 422;
export const STALE_BOARD_TEXT = "restart the board: its code changed since it started";
export const PAGE_CHANGED_TEXT = "page code changed: save your edits, then reload";
export async function postAction(action, body) {
  const boardId = state.activeBoardId;
  if (!boardId) {
    return;
  }
  state.actionRefusal = "";
  try {
    const response = await request(`/api/${boardId}/${action}`, {
      method: "POST",
      body: JSON.stringify(body)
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
