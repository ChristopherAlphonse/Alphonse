// Generated from ask/transport.ts by scripts/build-dashboard.ts. Do not edit.
import { requireElement } from "/static/lib/dom.js";
import { parseAskResponse } from "/static/store/payloads.js";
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
  requireDependencies
} from "/static/ask/state.js";
const ASK_REQUEST_TIMEOUT_MS = 310000;
function buildAskBody(boardView, question) {
  return {
    board: boardView.definition.id,
    id: boardView.openId ?? "",
    question,
    session: boardView.session,
    engine: askState.selectedEngine,
    model: selectMenus.model.value,
    effort: selectMenus.effort.value
  };
}
export async function requestAnswer(question) {
  const askDependencies = requireDependencies();
  const boardView = askDependencies.getView();
  const [firstLine = ""] = question.split(`
`);
  requireElement(ELEMENT.question).textContent = `${boardView.definition.label}: ${firstLine}`;
  appendChatBubble(BUBBLE.me, question);
  try {
    const response = await askDependencies.request(API.ask, {
      method: "POST",
      body: JSON.stringify(buildAskBody(boardView, question)),
      timeoutMs: ASK_REQUEST_TIMEOUT_MS
    });
    const payload = await response.json();
    const reply = parseAskResponse(payload);
    boardView.session = reply.session ?? boardView.session;
    if (reply.contextPct !== undefined) {
      askState.contextPct = reply.contextPct;
      showCompact();
    }
    const answerText = reply.error ?? reply.answer ?? "";
    appendChatBubble(reply.error ? BUBBLE.err : BUBBLE.bot, answerText, true, reply.error ? "" : BOT_DISPLAY_NAME);
    await askDependencies.pollBoard(boardView.definition.id);
    return answerText;
  } catch {
    appendChatBubble(BUBBLE.err, OFFLINE);
    return OFFLINE;
  }
}
