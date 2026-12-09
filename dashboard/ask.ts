import { createButton, createElement, requireElement } from "/static/dom.js";
import { renderMarkdown } from "/static/markdown.js";
import { isRecord, parseAskResponse, parseChatTurns, type RequestFn } from "/static/payloads.js";
import type { BoardView } from "/static/types.js";

interface AskDependencies {
  request: RequestFn;
  getView: () => BoardView;
  viewsByBoardId: Map<string, BoardView>;
  pollBoard: (boardId: string) => Promise<void>;
}

type MenuOption = { value: string; label: string };

interface AskMenu {
  value: string;
  options: MenuOption[];
  placeholder: string;
  defaultLabel: string;
  render: () => void;
}

interface AskState {
  availableEngines: string[];
  modelsByEngine: Record<string, string[]>;
  selectedEngine: string;
  autoCompact: boolean;
  compactAt: number;
  contextPct: number | null;
  redactSecrets: boolean;
  redactPatterns: number;
  redactError: string;
}

let dependencies: AskDependencies | null = null;

const API = {
  ask: "/api/ask",
  chat: "/api/chat",
  compact: "/api/compact",
  redact: "/api/redact",
} as const;

const ELEMENT = {
  sheet: "ask-sheet",
  log: "ask-log",
  history: "ask-history",
  close: "ask-close",
  input: "ask-input",
  form: "ask-form",
  question: "ask-q",
  compact: "compact-btn",
  redact: "redact-btn",
  contextPct: "ctx-pct",
  engines: "engines",
  modelWrap: "model-wrap",
} as const;

const BUBBLE = { me: "me", bot: "bot", err: "err" } as const;
type Bubble = (typeof BUBBLE)[keyof typeof BUBBLE];

const MENU = { model: "model", effort: "effort" } as const;
const SELECTED_CLASS = "on";
const DEFAULT_LABEL = "Default";
const OFFLINE = "offline";
const ACT_MODE = "act";
// Keep in step with COMPACT_AT in src/board/engines.ts; the server's answer replaces it on load.
const DEFAULT_COMPACT_AT = 50;

const ASK_REQUEST_TIMEOUT_MS = 310_000;

const state: AskState = {
  availableEngines: [],
  modelsByEngine: {},
  selectedEngine: "",
  autoCompact: true,
  compactAt: DEFAULT_COMPACT_AT,
  contextPct: null,
  redactSecrets: true,
  redactPatterns: 0,
  redactError: "",
};

const ENGINE_LABELS: Record<string, string> = {
  claude: "Claude Code",
  opencode: "OpenCode",
  kiro: "Kiro",
};

// Simple drawn marks, not the official logos: the page may not load outside images.
const ENGINE_ICONS: Record<string, string> = {
  claude:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><g stroke="#d97757" stroke-width="2.6" stroke-linecap="round"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4"/></g></svg>',
  kiro: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#9046ff" d="M12 2.5c-4.4 0-7.5 3.3-7.5 7.9v8.6c0 1.2 1.3 1.8 2.2 1l1.5-1.3c.5-.4 1.2-.4 1.7 0l1.1 1c.6.5 1.4.5 2 0l1.1-1c.5-.4 1.2-.4 1.7 0l1.5 1.3c.9.8 2.2.2 2.2-1v-8.6c0-4.6-3.1-7.9-7.5-7.9z"/><circle cx="9.2" cy="10.5" r="1.3" fill="#fff"/><circle cx="14.8" cy="10.5" r="1.3" fill="#fff"/></svg>',
  opencode:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M5 3h14v18H5V3zm4 4v10h6V7H9z"/></svg>',
};

const BOT_DISPLAY_NAME = "Alphonse Bot";
const EFFORTS = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
  { value: "max", label: "Max" },
];
const openMenuCloseCallbacks = new Set<() => void>();

function requireDependencies(): AskDependencies {
  if (!dependencies) {
    throw new Error("ask is not initialized");
  }
  return dependencies;
}

const SPEAKER: Partial<Record<Bubble, string>> = { [BUBBLE.me]: "You", [BUBBLE.bot]: "Agent" };

function appendChatBubble(className: Bubble, text: string, revealSheet = true, author = ""): void {
  const sheet = requireElement(ELEMENT.sheet);
  if (revealSheet) {
    sheet.hidden = false;
  }
  const line = createElement("div", className);
  const name = author || SPEAKER[className] || "";
  if (name) {
    line.append(createElement("div", "botname", name));
  }
  if (className === BUBBLE.bot) {
    line.append(renderMarkdown(text));
  } else {
    line.append(text);
  }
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

/** Each callback removes itself from the set, so close from a copy. */
function closeOpenMenus(): void {
  // oxlint-disable-next-line unicorn/no-useless-spread
  for (const closeCallback of [...openMenuCloseCallbacks]) {
    closeCallback();
  }
}

function createMenu(
  menuId: string,
  options: MenuOption[],
  onSelectionChange?: () => void,
): AskMenu {
  const triggerButton = requireElement(`${menuId}-btn`);
  const popup = requireElement(`${menuId}-pop`);
  const label = requireElement(`${menuId}-label`);
  const menu: AskMenu = {
    value: "",
    options,
    placeholder: menuId,
    defaultLabel: DEFAULT_LABEL,
    render,
  };
  const closeMenu = (): void => {
    popup.hidden = true;
    triggerButton.setAttribute("aria-expanded", "false");
    openMenuCloseCallbacks.delete(closeMenu);
  };
  function render(): void {
    const currentOption = menu.options.find((option) => option.value === menu.value);
    label.textContent = currentOption && menu.value ? currentOption.label : menu.placeholder;
    popup.replaceChildren(
      ...[{ value: "", label: menu.defaultLabel }, ...menu.options].map((option) => {
        const optionButton = createButton(
          "",
          `popitem${option.value === menu.value ? ` ${SELECTED_CLASS}` : ""}`,
          () => {
            menu.value = option.value;
            render();
            closeMenu();
            onSelectionChange?.();
          },
        );
        optionButton.setAttribute("role", "option");
        optionButton.setAttribute("aria-selected", String(option.value === menu.value));
        optionButton.append(
          createElement("span", "", option.label),
          createElement("span", "tick", option.value === menu.value ? "✓" : ""),
        );
        return optionButton;
      }),
    );
  }
  triggerButton.onclick = (event) => {
    event.stopPropagation();
    const wasMenuOpen = !popup.hidden;
    closeOpenMenus();
    if (wasMenuOpen) {
      return;
    }
    render();
    popup.hidden = false;
    triggerButton.setAttribute("aria-expanded", "true");
    openMenuCloseCallbacks.add(closeMenu);
  };
  render();
  return menu;
}

const selectMenus = {
  model: createMenu(MENU.model, []),
  effort: createMenu(MENU.effort, EFFORTS, () => updateEffortBars()),
};

/** The chat bar on claude runs cheap unless the user picks (the server does the same). Say so on the buttons. */
const CHEAP_ENGINE = "claude";
const ACT_MODEL = "haiku";
const ACT_EFFORT = "low";

function showActDefaults(): void {
  const cheap = state.selectedEngine === CHEAP_ENGINE;
  const shownModel = cheap ? ACT_MODEL : "";
  selectMenus.model.placeholder = shownModel || MENU.model;
  selectMenus.model.defaultLabel = shownModel ? `${DEFAULT_LABEL} (${shownModel})` : DEFAULT_LABEL;
  selectMenus.effort.placeholder = cheap ? ACT_EFFORT : MENU.effort;
  selectMenus.effort.defaultLabel = cheap ? `${DEFAULT_LABEL} (${ACT_EFFORT})` : DEFAULT_LABEL;
  selectMenus.model.render();
  selectMenus.effort.render();
  updateEffortBars();
}

function updateEffortBars(): void {
  const effective =
    selectMenus.effort.value || (selectMenus.effort.placeholder === ACT_EFFORT ? ACT_EFFORT : "");
  const bars = document.querySelectorAll("#effort-icon .b");
  // The icon draws fewer bars than there are efforts, so the top efforts share a full icon.
  const barCount = Math.min(
    EFFORTS.findIndex((effort) => effort.value === effective) + 1,
    bars.length,
  );
  for (const [index, bar] of bars.entries()) {
    bar.classList.toggle(SELECTED_CLASS, index < barCount);
  }
}

updateEffortBars();

function showCompact(): void {
  const button = requireElement(ELEMENT.compact);
  button.textContent = state.autoCompact
    ? `Auto-compact on, ${state.compactAt}%`
    : "Auto-compact off";
  button.setAttribute("aria-checked", String(state.autoCompact));
  button.title = state.autoCompact
    ? `On for the whole board: the ask bar and every stage run compact past ${state.compactAt}% of the context window.`
    : "Off: Alphonse sets no compaction. Each CLI keeps its own defaults.";
  requireElement(ELEMENT.contextPct).textContent =
    state.contextPct === null ? "" : `${state.contextPct}% full`;
}

function applyCompact(payload: unknown): void {
  if (isRecord(payload)) {
    const { auto_compact: on, compact_at: at } = payload;
    if (typeof on === "boolean") {
      state.autoCompact = on;
    }
    if (typeof at === "number") {
      state.compactAt = at;
    }
  }
  showCompact();
}

async function loadCompact(): Promise<void> {
  try {
    const response = await requireDependencies().request(API.compact);
    if (response.ok) {
      applyCompact(await response.json());
    }
  } catch {
    // the button keeps its default until the server answers
  }
}

function showRedact(): void {
  const button = requireElement(ELEMENT.redact);
  button.textContent = state.redactSecrets ? "Redaction on" : "Redaction off";
  button.setAttribute("aria-checked", String(state.redactSecrets));
  const extra = state.redactPatterns ? ` plus ${state.redactPatterns} of your own patterns` : "";
  if (state.redactError) {
    button.title = `The redact list in config.json is invalid, so agent runs stop until you fix it: ${state.redactError}`;
  } else if (state.redactSecrets) {
    button.title = `On: tokens, keys and passwords are masked in saved run records and the guard log${extra}. Edit the patterns under "redact" in config.json.`;
  } else {
    button.title =
      "Off: run records and the guard log keep agent output exactly as printed, secrets included.";
  }
  button.classList.toggle("warn", Boolean(state.redactError) || !state.redactSecrets);
}

function applyRedact(payload: unknown): void {
  if (isRecord(payload)) {
    const { redact_secrets: on, patterns, error } = payload;
    if (typeof on === "boolean") {
      state.redactSecrets = on;
    }
    if (typeof patterns === "number") {
      state.redactPatterns = patterns;
    }
    state.redactError = typeof error === "string" ? error : "";
  }
  showRedact();
}

async function loadRedact(): Promise<void> {
  try {
    const response = await requireDependencies().request(API.redact);
    if (response.ok) {
      applyRedact(await response.json());
    }
  } catch {
    // the button keeps its default until the server answers
  }
}

function registerAskEvents(): void {
  requireElement(ELEMENT.redact).onclick = async () => {
    try {
      const response = await requireDependencies().request(API.redact, {
        method: "POST",
        body: JSON.stringify({ on: !state.redactSecrets }),
      });
      if (response.ok) {
        applyRedact(await response.json());
      }
    } catch {
      // offline: the button keeps showing the saved value
    }
  };
  showRedact();
  void loadRedact();
  requireElement(ELEMENT.compact).onclick = async () => {
    try {
      const response = await requireDependencies().request(API.compact, {
        method: "POST",
        body: JSON.stringify({ on: !state.autoCompact }),
      });
      if (response.ok) {
        applyCompact(await response.json());
      }
    } catch {
      // offline: the button keeps showing the saved value
    }
  };
  showCompact();
  void loadCompact();
  requireElement(ELEMENT.history).onclick = () => {
    const sheet = requireElement(ELEMENT.sheet);
    sheet.hidden = !sheet.hidden;
    sheet.scrollTop = sheet.scrollHeight;
  };
  requireElement(ELEMENT.close).onclick = () => {
    requireElement(ELEMENT.sheet).hidden = true;
  };

  const composerElement = requireElement(ELEMENT.input);
  if (!(composerElement instanceof HTMLTextAreaElement)) {
    throw new Error(`${ELEMENT.input} is not a textarea`);
  }
  const formElement = requireElement(ELEMENT.form);
  if (!(formElement instanceof HTMLFormElement)) {
    throw new Error(`${ELEMENT.form} is not a form`);
  }

  composerElement.addEventListener("input", () => {
    composerElement.style.height = "auto";
    composerElement.style.height = `${composerElement.scrollHeight}px`;
  });
  composerElement.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      formElement.requestSubmit();
    }
  });
  formElement.onsubmit = (event) => {
    event.preventDefault();
    const question = composerElement.value.trim();
    if (!question) {
      return;
    }
    composerElement.value = "";
    composerElement.style.height = "auto";
    void requestAnswer(question);
  };

  document.addEventListener("pointerdown", (event) => {
    if (!(event.target instanceof HTMLElement) || !event.target.closest(".menu")) {
      closeOpenMenus();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }
    if (openMenuCloseCallbacks.size) {
      closeOpenMenus();
      return;
    }
    requireElement(ELEMENT.sheet).hidden = true;
  });
}

export function initializeAsk(newDependencies: AskDependencies): void {
  dependencies = newDependencies;
  registerAskEvents();
}

export async function requestAnswer(question: string): Promise<string> {
  const askDependencies = requireDependencies();
  const boardView = askDependencies.getView();
  requireElement(ELEMENT.question).textContent =
    `${boardView.definition.label}: ${question.split("\n")[0] ?? ""}`;
  appendChatBubble(BUBBLE.me, question);
  try {
    const requestBody = {
      board: boardView.definition.id,
      id: boardView.openId ?? "",
      question,
      session: boardView.session,
      engine: state.selectedEngine,
      model: selectMenus.model.value,
      effort: selectMenus.effort.value,
    };
    const response = await askDependencies.request(API.ask, {
      method: "POST",
      body: JSON.stringify(requestBody),
      timeoutMs: ASK_REQUEST_TIMEOUT_MS,
    });
    const payload: unknown = await response.json();
    const reply = parseAskResponse(payload);
    boardView.session = reply.session ?? boardView.session;
    if (reply.contextPct !== undefined) {
      state.contextPct = reply.contextPct;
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

export function showComposer(): void {
  const composer = requireElement(ELEMENT.input);
  if (composer instanceof HTMLTextAreaElement) {
    composer.placeholder = "Tell Alphonse Bot what to change on the board";
  }
  showActDefaults();
}

export function showEngine(): void {
  const askDependencies = requireDependencies();
  requireElement(ELEMENT.engines).replaceChildren(
    ...state.availableEngines.map((engineName) => {
      const engineButton = createElement(
        "button",
        `eng${engineName === state.selectedEngine ? ` ${SELECTED_CLASS}` : ""}`,
      );
      engineButton.type = "button";
      engineButton.title = ENGINE_LABELS[engineName] ?? engineName;
      engineButton.setAttribute("role", "radio");
      engineButton.setAttribute("aria-checked", String(engineName === state.selectedEngine));
      const engineIcon = createElement("span");
      engineIcon.innerHTML = ENGINE_ICONS[engineName] ?? "";
      engineButton.append(
        engineIcon,
        ...(engineName === state.selectedEngine
          ? [createElement("span", "", ENGINE_LABELS[engineName] ?? engineName)]
          : []),
      );
      engineButton.onclick = () => {
        state.selectedEngine = engineName;
        for (const boardView of askDependencies.viewsByBoardId.values()) {
          boardView.session = "";
        }
        showEngine();
      };
      return engineButton;
    }),
  );
  selectMenus.model.options = (state.modelsByEngine[state.selectedEngine] ?? []).map(
    (modelName) => ({
      value: modelName,
      label: modelName,
    }),
  );
  if (!selectMenus.model.options.some((option) => option.value === selectMenus.model.value)) {
    selectMenus.model.value = "";
  }
  showActDefaults();
  requireElement(ELEMENT.modelWrap).hidden = !state.modelsByEngine[state.selectedEngine]?.length;
}

export function setAvailableEngines(
  engineNames: string[],
  modelsByEngine: Record<string, string[]>,
): void {
  state.modelsByEngine = modelsByEngine;
  state.availableEngines = engineNames;
  state.selectedEngine = engineNames[0] ?? "";
}
