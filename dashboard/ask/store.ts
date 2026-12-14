import { useSyncExternalStore } from "react";
import { keptModel, type ChatBubble, type MenuName } from "@/ask/options.ts";
import { state } from "@/store/state.ts";

export interface AskState {
  engines: string[];
  modelsByEngine: Record<string, string[]>;
  engine: string;
  model: string;
  effort: string;
  openMenu: MenuName | null;
  autoCompact: boolean;
  compactAt: number;
  contextPct: number | null;
  bubbles: ChatBubble[];
  sheetOpen: boolean;
  question: string;
}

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
  contextPct: null,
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
    for (const boardView of state.viewsByBoardId.values()) {
      boardView.session = "";
    }
    update({ engine, model: keptModel(current.model, modelsFor(engine)) });
  },
  toggleMenu: (menu: MenuName) => update({ openMenu: current.openMenu === menu ? null : menu }),
  hasOpenMenu: (): boolean => current.openMenu !== null,
  closeMenus: () => update({ openMenu: null }),
  pick: (menu: MenuName, value: string) => update({ [menu]: value, openMenu: null }),
  append: (bubbles: ChatBubble[], reveal: boolean) =>
    update({
      bubbles: [...current.bubbles, ...bubbles],
      sheetOpen: current.sheetOpen || reveal,
    }),
  ask: (question: string) => update({ question }),
  restore: (bubbles: ChatBubble[], question: string) =>
    update({ bubbles: [...bubbles, ...current.bubbles], question: current.question || question }),
  toggleSheet: () => update({ sheetOpen: !current.sheetOpen }),
  closeSheet: () => update({ sheetOpen: false }),
  setCompact: (autoCompact: boolean, compactAt: number) => update({ autoCompact, compactAt }),
  setContextPct: (contextPct: number) => update({ contextPct }),
};
