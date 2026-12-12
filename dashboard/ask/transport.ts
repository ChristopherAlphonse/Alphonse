import { requireElement } from "/static/lib/dom.js";
import { parseAskResponse } from "/static/store/payloads.js";
import type { BoardView } from "/static/store/types.js";
import { appendChatBubble } from "/static/ask/chat.js";
import { showCompact } from "/static/ask/compact.js";
import { selectMenus } from "/static/ask/menu.js";
import {
  API,
  askState,
  BOT_DISPLAY_NAME,
  BUBBLE,
  ELEMENT,
  OFFLINE,
  requireDependencies,
} from "/static/ask/state.js";

const ASK_REQUEST_TIMEOUT_MS = 310_000;

function buildAskBody(boardView: BoardView, question: string) {
  return {
    board: boardView.definition.id,
    id: boardView.openId ?? "",
    question,
    session: boardView.session,
    engine: askState.selectedEngine,
    model: selectMenus.model.value,
    effort: selectMenus.effort.value,
  };
}

export async function requestAnswer(question: string): Promise<string> {
  const askDependencies = requireDependencies();
  const boardView = askDependencies.getView();
  const [firstLine = ""] = question.split("\n");
  requireElement(ELEMENT.question).textContent = `${boardView.definition.label}: ${firstLine}`;
  appendChatBubble(BUBBLE.me, question);
  try {
    const response = await askDependencies.request(API.ask, {
      method: "POST",
      body: JSON.stringify(buildAskBody(boardView, question)),
      timeoutMs: ASK_REQUEST_TIMEOUT_MS,
    });
    const payload: unknown = await response.json();
    const reply = parseAskResponse(payload);
    boardView.session = reply.session ?? boardView.session;
    if (reply.contextPct !== undefined) {
      askState.contextPct = reply.contextPct;
      showCompact();
    }
    const answerText = reply.error ?? reply.answer ?? "";
    appendChatBubble(
      reply.error ? BUBBLE.err : BUBBLE.bot,
      answerText,
      true,
      reply.error ? "" : BOT_DISPLAY_NAME,
    );
    await askDependencies.pollBoard(boardView.definition.id);
    return answerText;
  } catch {
    appendChatBubble(BUBBLE.err, OFFLINE);
    return OFFLINE;
  }
}
