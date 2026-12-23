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
const ACT_DEFAULTS: Record<string, Record<MenuName, string>> = {
  claude: { model: "haiku", effort: "low" },
  kiro: { model: "claude-haiku-5.5", effort: "low" },
  opencode: { model: "big pickle", effort: "low" },
};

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

export function questionHeading(boardLabel: string, question: string): string {
  const [firstLine = ""] = question.split("\n");
  return boardLabel ? `${boardLabel}: ${firstLine}` : firstLine;
}

const LABELLED_OPTIONS: Partial<Record<MenuName, MenuOption[]>> = { effort: EFFORTS };

export function menuDefaults(menu: MenuName, engine: string) {
  const value = ACT_DEFAULTS[engine]?.[menu] ?? "";
  const shown = menuLabel(LABELLED_OPTIONS[menu] ?? [], value, value);
  return {
    placeholder: shown || menu,
    defaultLabel: shown ? `${DEFAULT_LABEL} (${shown})` : DEFAULT_LABEL,
  };
}

export function menuLabel(options: MenuOption[], value: string, placeholder: string): string {
  const current = options.find((option) => option.value === value);
  return current && value ? current.label : placeholder;
}

export function effortBarCount(effort: string, engine: string, barCount: number): number {
  const effective = effort || (ACT_DEFAULTS[engine]?.effort ?? "");
  return Math.min(EFFORTS.findIndex((option) => option.value === effective) + 1, barCount);
}

export function modelOptions(models: readonly string[]): MenuOption[] {
  return models.map((model) => ({ value: model, label: model }));
}

export function keptModel(model: string, models: readonly string[]): string {
  return models.includes(model) ? model : "";
}

type CompactState = { autoCompact: boolean; compactAt: number };

// oxlint-disable no-magic-numbers -- the percents are the menu's choices, named by this table
const COMPACT_THRESHOLDS = [30, 40, 50, 60];
// oxlint-enable no-magic-numbers
/** The value a compaction choice carries when it turns compaction off. */
export const COMPACT_OFF = "off";

/**
 * Rows of the compaction menu: Off, then each offered threshold, with `on` marking the saved one.
 * A threshold set by hand outside the offered list marks no row.
 */
export function compactChoices({ autoCompact, compactAt }: CompactState) {
  return [
    { value: COMPACT_OFF, label: "Off", on: !autoCompact },
    ...COMPACT_THRESHOLDS.map((pct) => ({
      value: String(pct),
      label: `${pct}%`,
      on: autoCompact && pct === compactAt,
    })),
  ];
}

export function compactText({ autoCompact, compactAt }: CompactState) {
  return {
    label: autoCompact ? `Compact ${compactAt}%` : "Compact off",
    title: autoCompact
      ? `On for the whole board: the ask bar and every stage run compact past ${compactAt}% of the context window.`
      : "Off: Alphonse sets no compaction. Each CLI keeps its own defaults.",
  };
}

export const contextText = (contextPct: number | null): string =>
  contextPct === null ? "" : `${contextPct}% full`;
