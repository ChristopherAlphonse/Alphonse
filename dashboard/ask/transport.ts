import {
  BOT_DISPLAY_NAME,
  bubble,
  bubblesFromTurns,
  OFFLINE,
  questionHeading,
} from "@/ask/options.ts";
import { ask, askState } from "@/ask/store.ts";
import { docsState } from "@/docs/store.ts";
import { isRecord, parseAskResponse, parseChatTurns, request } from "@/store/payloads.ts";
import { pollBoard } from "@/store/poll.ts";
import { currentView, state } from "@/store/state.ts";

const API = { ask: "/api/ask", chat: "/api/chat", compact: "/api/compact" } as const;
const ASK_REQUEST_TIMEOUT_MS = 310_000;

export async function requestAnswer(question: string): Promise<string> {
  const boardView = currentView();
  ask.ask(questionHeading(boardView.definition.label, question));
  ask.append([bubble("me", question)]);
  const { engine, model, effort } = askState();
  try {
    const response = await request(API.ask, {
      method: "POST",
      body: JSON.stringify({
        board: boardView.definition.id,
        id: boardView.openId ?? "",
        question,
        session: boardView.session,
        engine,
        model,
        effort,
        doc: docsState().open ? docsState().doc : "",
      }),
      timeoutMs: ASK_REQUEST_TIMEOUT_MS,
    });
    const reply = parseAskResponse((await response.json()) as unknown);
    boardView.session = reply.session ?? boardView.session;
    if (reply.contextPct !== undefined) {
      ask.setContextPct(reply.contextPct);
    }
    const answerText = reply.error ?? reply.answer ?? "";
    ask.append([
      bubble(reply.error ? "err" : "bot", answerText, reply.error ? "" : BOT_DISPLAY_NAME),
    ]);
    await pollBoard(boardView.definition.id);
    return answerText;
  } catch {
    ask.append([bubble("err", OFFLINE)]);
    return OFFLINE;
  }
}

export async function restoreChat(): Promise<void> {
  try {
    const response = await request(API.chat);
    if (!response.ok) {
      return;
    }
    const turns = parseChatTurns((await response.json()) as unknown);
    const last = turns.at(-1);
    const label = last ? (state.viewsByBoardId.get(last.board)?.definition.label ?? "") : "";
    ask.restore(bubblesFromTurns(turns), last ? questionHeading(label, last.question) : "");
  } catch {
    // the log is a convenience; the board works without it
  }
}

function applyCompact(payload: unknown): void {
  if (!isRecord(payload)) {
    return;
  }
  const { autoCompact, compactAt } = askState();
  const { auto_compact: on, compact_at: at } = payload;
  ask.setCompact(
    typeof on === "boolean" ? on : autoCompact,
    typeof at === "number" ? at : compactAt,
  );
}

export async function loadCompact(): Promise<void> {
  try {
    const response = await request(API.compact);
    if (response.ok) {
      applyCompact(await response.json());
    }
  } catch {
    // the button keeps its default until the server answers
  }
}

/**
 * Saves the board-wide compaction setting: off, or on at a threshold percent.
 * The store takes the server's answer, so a refused or offline save leaves the button as it was.
 */
export async function saveCompact(change: { on: boolean; at?: number }): Promise<void> {
  try {
    const response = await request(API.compact, {
      method: "POST",
      body: JSON.stringify(change),
    });
    if (response.ok) {
      applyCompact(await response.json());
    }
  } catch {
    // offline: the button keeps showing the saved value
  }
}
