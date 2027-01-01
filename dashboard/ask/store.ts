import { useSyncExternalStore } from "react";
import { keptModel, type ChatBubble, type MenuName } from "@/ask/options.ts";
import { onStateChange, state } from "@/store/state.ts";

/** One conversation with the CLI: the session to resume, and how full its context was last time. */
export interface Chat {
  session: string;
  contextPct: number | null;
}

export interface AskState {
  engines: string[];
  modelsByEngine: Record<string, string[]>;
  engine: string;
  model: string;
  effort: string;
  openMenu: MenuName | null;
  autoCompact: boolean;
  compactAt: number;
  chats: Record<string, Chat>;
  bubbles: ChatBubble[];
  sheetOpen: boolean;
  question: string;
}

const NEW_CHAT: Chat = { session: "", contextPct: null };

// Keep in step with COMPACT_AT in src/board/engines/compact.ts; the server's answer replaces it on load.
const DEFAULT_COMPACT_AT = 50;

let current: AskState = {
  engines: [],
  modelsByEngine: {},
  engine: "",
  model: "",
  effort: "",
  openMenu: null,
  autoCompact: true,
  compactAt: DEFAULT_COMPACT_AT,
  chats: {},
  bubbles: [],
  sheetOpen: false,
  question: "",
};
const listeners = new Set<() => void>();

function update(next: Partial<AskState>): void {
  current = { ...current, ...next };
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const askState = (): AskState => current;

export function useAskState(): AskState {
  return useSyncExternalStore(subscribe, askState);
}

/** Names the chat in view. Each job on each board has its own, and so does a board with no open job. */
export function openChatId(): string {
  const boardId = state.activeBoardId ?? "";
  return `${boardId}/${state.viewsByBoardId.get(boardId)?.openId ?? ""}`;
}

export const openChat = (): Chat => current.chats[openChatId()] ?? NEW_CHAT;

function subscribeToOpenChat(listener: () => void): () => void {
  const stops = [subscribe(listener), onStateChange(listener)];
  return () => {
    for (const stop of stops) {
      stop();
    }
  };
}

export function useOpenChat(): Chat {
  return useSyncExternalStore(subscribeToOpenChat, openChat);
}

function modelsFor(engine: string): string[] {
  return current.modelsByEngine[engine] ?? [];
}

export const ask = {
  setEngines: (engines: string[], modelsByEngine: Record<string, string[]>): void => {
    const [engine = ""] = engines;
    update({
      engines,
      modelsByEngine,
      engine,
      model: keptModel(current.model, modelsByEngine[engine] ?? []),
    });
  },
  pickEngine: (engine: string): void => {
    update({ chats: {}, engine, model: keptModel(current.model, modelsFor(engine)) });
  },
  toggleMenu: (menu: MenuName) => update({ openMenu: current.openMenu === menu ? null : menu }),
  hasOpenMenu: (): boolean => current.openMenu !== null,
  closeMenus: () => update({ openMenu: null }),
  pick: (menu: MenuName, value: string) => update({ [menu]: value, openMenu: null }),
  append: (bubbles: ChatBubble[]) =>
    update({ bubbles: [...current.bubbles, ...bubbles], sheetOpen: true }),
  ask: (question: string) => update({ question }),
  restore: (bubbles: ChatBubble[], question: string) =>
    update({ bubbles: [...bubbles, ...current.bubbles], question: current.question || question }),
  toggleSheet: () => update({ sheetOpen: !current.sheetOpen }),
  closeSheet: () => update({ sheetOpen: false }),
  setCompact: (autoCompact: boolean, compactAt: number) => update({ autoCompact, compactAt }),
  /**
   * Stores what a reply says about its chat. An empty `session` ends the chat, so the next message
   * starts a new one; a reply without `session` changes nothing.
   */
  updateChat: (
    chatId: string,
    { session, contextPct }: { session?: string | undefined; contextPct?: number | undefined },
  ) => {
    if (session === undefined) {
      return;
    }
    const chat = session ? { session, contextPct: contextPct ?? null } : NEW_CHAT;
    update({ chats: { ...current.chats, [chatId]: chat } });
  },
};
