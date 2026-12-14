import type { ChatTurn } from "@/store/payloads.ts";

export type Bubble = "me" | "bot" | "err";
export type MenuName = "model" | "effort";
export type MenuOption = { value: string; label: string };

export interface ChatBubble {
  kind: Bubble;
  text: string;
  name: string;
}

export const BOT_DISPLAY_NAME = "Alphonse Bot";
export const OFFLINE = "offline";

const ACT_MODE = "act";
const SPEAKER: Partial<Record<Bubble, string>> = { me: "You", bot: "Agent" };
const DEFAULT_LABEL = "Default";
export const EFFORTS: MenuOption[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
  { value: "max", label: "Max" },
];
// The chat bar on claude runs cheap unless the user picks (the server does the same). Say so on the buttons.
const CHEAP_ENGINE = "claude";
const ACT_DEFAULTS: Record<MenuName, string> = { model: "haiku", effort: "low" };

export function bubble(kind: Bubble, text: string, author = ""): ChatBubble {
  return { kind, text, name: author || SPEAKER[kind] || "" };
}

export function bubblesFromTurns(turns: ChatTurn[]): ChatBubble[] {
  return turns.flatMap((turn) => {
    const question = bubble("me", turn.question);
    if (!turn.answer && !turn.error) {
      return [question];
    }
    const author = turn.mode === ACT_MODE && !turn.error ? BOT_DISPLAY_NAME : "";
    return [question, bubble(turn.error ? "err" : "bot", turn.error || turn.answer, author)];
  });
}

/** The sheet's heading: the board the question went to and its first line. */
export function questionHeading(boardLabel: string, question: string): string {
  const [firstLine = ""] = question.split("\n");
  return boardLabel ? `${boardLabel}: ${firstLine}` : firstLine;
}

/** What a menu shows when nothing is picked: the cheap act default on claude, else its own name. */
export function menuDefaults(menu: MenuName, engine: string) {
  const shown = engine === CHEAP_ENGINE ? ACT_DEFAULTS[menu] : "";
  return {
    placeholder: shown || menu,
    defaultLabel: shown ? `${DEFAULT_LABEL} (${shown})` : DEFAULT_LABEL,
  };
}

export function menuLabel(options: MenuOption[], value: string, placeholder: string): string {
  const current = options.find((option) => option.value === value);
  return current && value ? current.label : placeholder;
}

/** The icon draws fewer bars than there are efforts, so the top efforts share a full icon. */
export function effortBarCount(effort: string, engine: string, barCount: number): number {
  const effective = effort || (engine === CHEAP_ENGINE ? ACT_DEFAULTS.effort : "");
  return Math.min(EFFORTS.findIndex((option) => option.value === effective) + 1, barCount);
}

export function modelOptions(models: readonly string[]): MenuOption[] {
  return models.map((model) => ({ value: model, label: model }));
}

/** A picked model survives an engine change only when the new engine offers it too. */
export function keptModel(model: string, models: readonly string[]): string {
  return models.includes(model) ? model : "";
}

export function compactText(autoCompact: boolean, compactAt: number) {
  return {
    label: autoCompact ? `Auto-compact on, ${compactAt}%` : "Auto-compact off",
    title: autoCompact
      ? `On for the whole board: the ask bar and every stage run compact past ${compactAt}% of the context window.`
      : "Off: Alphonse sets no compaction. Each CLI keeps its own defaults.",
  };
}

export const contextText = (contextPct: number | null): string =>
  contextPct === null ? "" : `${contextPct}% full`;
