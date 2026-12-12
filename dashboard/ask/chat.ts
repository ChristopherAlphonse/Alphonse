import { createElement, requireElement } from "/static/lib/dom.js";
import { renderMarkdown } from "/static/lib/markdown.js";
import { parseChatTurns } from "/static/store/payloads.js";
import {
  API,
  BOT_DISPLAY_NAME,
  BUBBLE,
  ELEMENT,
  requireDependencies,
  type Bubble,
} from "/static/ask/state.js";

const ACT_MODE = "act";
const SPEAKER: Partial<Record<Bubble, string>> = { [BUBBLE.me]: "You", [BUBBLE.bot]: "Agent" };

export function appendChatBubble(
  className: Bubble,
  text: string,
  revealSheet = true,
  author = "",
): void {
  const sheet = requireElement(ELEMENT.sheet);
  if (revealSheet) {
    sheet.hidden = false;
  }
  const line = createElement("div", className);
  const name = author || SPEAKER[className] || "";
  if (name) {
    line.append(createElement("div", "botname", name));
  }
  line.append(className === BUBBLE.bot ? renderMarkdown(text) : text);
  requireElement(ELEMENT.log).append(line);
  sheet.scrollTop = sheet.scrollHeight;
}

export async function restoreChat(): Promise<void> {
  try {
    const response = await requireDependencies().request(API.chat);
    if (!response.ok) {
      return;
    }
    const savedTurns: unknown = await response.json();
    for (const turn of parseChatTurns(savedTurns)) {
      appendChatBubble(BUBBLE.me, turn.question, false);
      if (turn.answer || turn.error) {
        appendChatBubble(
          turn.error ? BUBBLE.err : BUBBLE.bot,
          turn.error || turn.answer,
          false,
          turn.mode === ACT_MODE && !turn.error ? BOT_DISPLAY_NAME : "",
        );
      }
    }
  } catch {
    // the log is a convenience; the board works without it
  }
}
