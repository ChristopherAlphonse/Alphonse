// Generated from ask-state.ts by scripts/build-dashboard.ts. Do not edit.
export const API = { ask: "/api/ask", chat: "/api/chat", compact: "/api/compact" };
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
  modelWrap: "model-wrap"
};
export const BUBBLE = { me: "me", bot: "bot", err: "err" };
export const SELECTED_CLASS = "on";
export const OFFLINE = "offline";
export const BOT_DISPLAY_NAME = "Alphonse Bot";
const DEFAULT_COMPACT_AT = 50;
export const askState = {
  availableEngines: [],
  modelsByEngine: {},
  selectedEngine: "",
  autoCompact: true,
  compactAt: DEFAULT_COMPACT_AT,
  contextPct: null
};
let dependencies = null;
export function setDependencies(newDependencies) {
  dependencies = newDependencies;
}
export function requireDependencies() {
  if (!dependencies) {
    throw new Error("ask is not initialized");
  }
  return dependencies;
}
