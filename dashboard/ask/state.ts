import type { RequestFn } from "/static/store/payloads.js";
import type { BoardView } from "/static/store/types.js";

export interface AskDependencies {
  request: RequestFn;
  getView: () => BoardView;
  viewsByBoardId: Map<string, BoardView>;
  pollBoard: (boardId: string) => Promise<void>;
}

interface AskState {
  availableEngines: string[];
  modelsByEngine: Record<string, string[]>;
  selectedEngine: string;
  autoCompact: boolean;
  compactAt: number;
  contextPct: number | null;
}

export const API = { ask: "/api/ask", chat: "/api/chat", compact: "/api/compact" } as const;

export const ELEMENT = {
  sheet: "ask-sheet",
  log: "ask-log",
  history: "ask-history",
  close: "ask-close",
  input: "ask-input",
  form: "ask-form",
  question: "ask-q",
  compact: "compact-btn",
  contextPct: "ctx-pct",
  engines: "engines",
  modelWrap: "model-wrap",
} as const;

export const BUBBLE = { me: "me", bot: "bot", err: "err" } as const;
export type Bubble = (typeof BUBBLE)[keyof typeof BUBBLE];

export const SELECTED_CLASS = "on";
export const OFFLINE = "offline";
export const BOT_DISPLAY_NAME = "Alphonse Bot";
// Keep in step with COMPACT_AT in src/board/engines/compact.ts; the server's answer replaces it on load.
const DEFAULT_COMPACT_AT = 50;

export const askState: AskState = {
  availableEngines: [],
  modelsByEngine: {},
  selectedEngine: "",
  autoCompact: true,
  compactAt: DEFAULT_COMPACT_AT,
  contextPct: null,
};

let dependencies: AskDependencies | null = null;

export function setDependencies(newDependencies: AskDependencies): void {
  dependencies = newDependencies;
}

export function requireDependencies(): AskDependencies {
  if (!dependencies) {
    throw new Error("ask is not initialized");
  }
  return dependencies;
}
