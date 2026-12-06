// Generated from ask.ts by scripts/build-dashboard.ts. Do not edit.
import { createButton, createElement, requireElement } from "/static/dom.js";
import { renderMarkdown } from "/static/markdown.js";
import { parseAskResponse, parseChatTurns } from "/static/payloads.js";
let dependencies = null;
const state = {
  availableEngines: [],
  modelsByEngine: {},
  selectedEngine: "",
  interactionMode: "chat",
  actUntil: "",
  claudeDefaultModel: (() => {
    try {
      return localStorage.getItem("alphonse-claude-default-model") ?? "";
    } catch {
      return "";
    }
  })()
};
const ENGINE_LABELS = {
  claude: "Claude Code",
  opencode: "OpenCode",
  kiro: "Kiro"
};
const ENGINE_ICONS = {
  claude: '<svg viewBox="0 0 24 24" aria-hidden="true"><g stroke="#d97757" stroke-width="2.6" stroke-linecap="round"><path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4"/></g></svg>',
  kiro: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#9046ff" d="M12 2.5c-4.4 0-7.5 3.3-7.5 7.9v8.6c0 1.2 1.3 1.8 2.2 1l1.5-1.3c.5-.4 1.2-.4 1.7 0l1.1 1c.6.5 1.4.5 2 0l1.1-1c.5-.4 1.2-.4 1.7 0l1.5 1.3c.9.8 2.2.2 2.2-1v-8.6c0-4.6-3.1-7.9-7.5-7.9z"/><circle cx="9.2" cy="10.5" r="1.3" fill="#fff"/><circle cx="14.8" cy="10.5" r="1.3" fill="#fff"/></svg>',
  opencode: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M5 3h14v18H5V3zm4 4v10h6V7H9z"/></svg>'
};
const BOT_DISPLAY_NAME = "Alphonse Bot";
const MODE_STORAGE_KEY = "alphonse-ask-mode";
const MODES = ["chat", "act"];
const MODE_DESCRIPTIONS = {
  chat: "Chat: answers questions. Changes it prepares wait for your Apply click.",
  act: "Act: Alphonse Bot changes the board for you, such as adding or moving a stage. On claude it uses haiku at low effort unless you pick a model or effort."
};
const EFFORT_BAR_COUNT = {
  "": 0,
  low: 1,
  medium: 2,
  high: 3,
  xhigh: 4,
  max: 4
};
const openMenuCloseCallbacks = new Set;
function requireDependencies() {
  if (!dependencies) {
    throw new Error("ask is not initialized");
  }
  return dependencies;
}
const SPEAKER = { me: "You", bot: "Agent" };
function appendChatBubble(className, text, revealSheet = true, author = "") {
  const sheet = requireElement("ask-sheet");
  if (revealSheet) {
    sheet.hidden = false;
  }
  const line = createElement("div", className);
  const name = author || SPEAKER[className] || "";
  if (name) {
    line.append(createElement("div", "botname", name));
  }
  if (className === "bot") {
    line.append(renderMarkdown(text));
  } else {
    line.append(text);
  }
  requireElement("ask-log").append(line);
  sheet.scrollTop = sheet.scrollHeight;
}
export async function restoreChat() {
  try {
    const response = await requireDependencies().request("/api/chat");
    if (!response.ok) {
      return;
    }
    const savedTurns = await response.json();
    for (const turn of parseChatTurns(savedTurns)) {
      appendChatBubble("me", turn.question, false);
      if (turn.answer || turn.error) {
        appendChatBubble(turn.error ? "err" : "bot", turn.error || turn.answer, false, turn.mode === "act" && !turn.error ? BOT_DISPLAY_NAME : "");
      }
    }
  } catch {}
}
function closeOpenMenus() {
  for (const closeCallback of [...openMenuCloseCallbacks]) {
    closeCallback();
  }
}
function createMenu(menuId, placeholder, options, onSelectionChange) {
  const triggerButton = requireElement(`${menuId}-btn`);
  const popup = requireElement(`${menuId}-pop`);
  const label = requireElement(`${menuId}-label`);
  const menu = { value: "", options, placeholder, defaultLabel: "Default", render };
  const closeMenu = () => {
    popup.hidden = true;
    triggerButton.setAttribute("aria-expanded", "false");
    openMenuCloseCallbacks.delete(closeMenu);
  };
  function render() {
    const currentOption = menu.options.find((option) => option.value === menu.value);
    label.textContent = currentOption && menu.value ? currentOption.label : menu.placeholder;
    popup.replaceChildren(...[{ value: "", label: menu.defaultLabel }, ...menu.options].map((option) => {
      const optionButton = createButton("", `popitem${option.value === menu.value ? " on" : ""}`, () => {
        menu.value = option.value;
        render();
        closeMenu();
        onSelectionChange?.();
      });
      optionButton.setAttribute("role", "option");
      optionButton.setAttribute("aria-selected", String(option.value === menu.value));
      optionButton.append(createElement("span", "", option.label), createElement("span", "tick", option.value === menu.value ? "✓" : ""));
      return optionButton;
    }));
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
  model: createMenu("model", "model", []),
  effort: createMenu("effort", "effort", [
    { value: "low", label: "Low" },
    { value: "medium", label: "Medium" },
    { value: "high", label: "High" },
    { value: "xhigh", label: "Extra high" },
    { value: "max", label: "Max" }
  ], () => updateEffortBars())
};
const ACT_MODEL = "haiku";
const ACT_EFFORT = "low";
const DEFAULT_MODEL_KEY = "alphonse-claude-default-model";
function rememberDefaultModel(model) {
  state.claudeDefaultModel = model;
  try {
    localStorage.setItem(DEFAULT_MODEL_KEY, model);
  } catch {}
  showActDefaults();
}
function showActDefaults() {
  const claude = state.selectedEngine === "claude";
  const cheap = (state.interactionMode === "act" || Boolean(state.actUntil)) && claude;
  const known = !cheap && claude ? state.claudeDefaultModel : "";
  const shownModel = cheap ? ACT_MODEL : known;
  selectMenus.model.placeholder = shownModel || "model";
  selectMenus.model.defaultLabel = shownModel ? `Default (${shownModel})` : "Default";
  selectMenus.effort.placeholder = cheap ? ACT_EFFORT : "effort";
  selectMenus.effort.defaultLabel = cheap ? `Default (${ACT_EFFORT})` : "Default";
  selectMenus.model.render();
  selectMenus.effort.render();
  updateEffortBars();
}
function updateEffortBars() {
  const effective = selectMenus.effort.value || (selectMenus.effort.placeholder === ACT_EFFORT ? ACT_EFFORT : "");
  const barCount = EFFORT_BAR_COUNT[effective] ?? 0;
  for (const [index, bar] of document.querySelectorAll("#effort-icon .b").entries()) {
    bar.classList.toggle("on", index < barCount);
  }
}
updateEffortBars();
function registerAskEvents() {
  requireElement("ask-history").onclick = () => {
    const sheet = requireElement("ask-sheet");
    sheet.hidden = !sheet.hidden;
    sheet.scrollTop = sheet.scrollHeight;
  };
  requireElement("ask-close").onclick = () => {
    requireElement("ask-sheet").hidden = true;
  };
  const composerElement = requireElement("ask-input");
  if (!(composerElement instanceof HTMLTextAreaElement)) {
    throw new Error("ask-input is not a textarea");
  }
  const formElement = requireElement("ask-form");
  if (!(formElement instanceof HTMLFormElement)) {
    throw new Error("ask-form is not a form");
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
    requestAnswer(question);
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
    requireElement("ask-sheet").hidden = true;
  });
}
export function initializeAsk(newDependencies) {
  dependencies = newDependencies;
  registerAskEvents();
}
export async function requestAnswer(question) {
  const askDependencies = requireDependencies();
  const boardView = askDependencies.getView();
  requireElement("ask-q").textContent = `${boardView.definition.label}: ${question.split(`
`)[0] ?? ""}`;
  appendChatBubble("me", question);
  try {
    const requestBody = {
      board: boardView.definition.id,
      id: boardView.openId ?? "",
      question,
      session: boardView.session,
      engine: state.selectedEngine,
      model: selectMenus.model.value,
      effort: selectMenus.effort.value,
      mode: state.interactionMode
    };
    const response = await askDependencies.request("/api/ask", {
      method: "POST",
      body: JSON.stringify(requestBody)
    });
    const payload = await response.json();
    const reply = parseAskResponse(payload);
    boardView.session = reply.session ?? boardView.session;
    if (reply.model && !requestBody.model && requestBody.mode === "chat" && !state.actUntil) {
      rememberDefaultModel(reply.model);
    }
    const answerText = reply.error ?? reply.answer ?? "";
    if (reply.actUntil || state.actUntil) {
      state.actUntil = reply.actUntil ?? "";
      state.interactionMode = state.actUntil ? "act" : "chat";
      showMode();
    }
    const isActAnswer = state.interactionMode === "act" && !reply.error;
    appendChatBubble(reply.error ? "err" : "bot", answerText, true, isActAnswer ? BOT_DISPLAY_NAME : "");
    await askDependencies.pollBoard(boardView.definition.id);
    return answerText;
  } catch {
    appendChatBubble("err", "offline");
    return "offline";
  }
}
async function endActOnServer() {
  try {
    const askDependencies = requireDependencies();
    const response = await askDependencies.request(`/api/${askDependencies.getView().definition.id}/actoff`, { method: "POST", body: JSON.stringify({ id: "" }) });
    return response.ok;
  } catch {
    return false;
  }
}
async function chooseMode(mode) {
  if (mode === "chat" && state.actUntil) {
    if (!await endActOnServer()) {
      requireElement("meta").textContent = "could not end Act mode: it is still on";
      return;
    }
    state.actUntil = "";
  }
  state.interactionMode = mode;
  try {
    localStorage.setItem(MODE_STORAGE_KEY, mode);
  } catch {}
  showMode();
}
export function showMode() {
  requireElement("modes").replaceChildren(...MODES.map((mode) => {
    const modeButton = createButton(mode === "chat" ? "Chat" : "Act", `mode${mode === state.interactionMode ? " on" : ""}`, () => void chooseMode(mode));
    modeButton.title = mode === "act" && state.actUntil ? `Act is on until ${new Date(state.actUntil).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} because you asked in chat. Click Chat to end it.` : MODE_DESCRIPTIONS[mode];
    modeButton.setAttribute("role", "radio");
    modeButton.setAttribute("aria-checked", String(mode === state.interactionMode));
    return modeButton;
  }));
  const composer = requireElement("ask-input");
  if (composer instanceof HTMLTextAreaElement) {
    composer.placeholder = state.interactionMode === "act" ? "Tell Alphonse Bot what to change on the board" : "Ask anything. Say: add a code review node, or turn on act mode";
  }
  showActDefaults();
}
export function showEngine() {
  const askDependencies = requireDependencies();
  requireElement("engines").replaceChildren(...state.availableEngines.map((engineName) => {
    const engineButton = createElement("button", `eng${engineName === state.selectedEngine ? " on" : ""}`);
    engineButton.type = "button";
    engineButton.title = ENGINE_LABELS[engineName] ?? engineName;
    engineButton.setAttribute("role", "radio");
    engineButton.setAttribute("aria-checked", String(engineName === state.selectedEngine));
    const engineIcon = createElement("span");
    engineIcon.innerHTML = ENGINE_ICONS[engineName] ?? "";
    engineButton.append(engineIcon, ...engineName === state.selectedEngine ? [createElement("span", "", ENGINE_LABELS[engineName] ?? engineName)] : []);
    engineButton.onclick = () => {
      state.selectedEngine = engineName;
      for (const boardView of askDependencies.viewsByBoardId.values()) {
        boardView.session = "";
      }
      showEngine();
    };
    return engineButton;
  }));
  selectMenus.model.options = (state.modelsByEngine[state.selectedEngine] ?? []).map((modelName) => ({
    value: modelName,
    label: modelName
  }));
  if (!selectMenus.model.options.some((option) => option.value === selectMenus.model.value)) {
    selectMenus.model.value = "";
  }
  showActDefaults();
  requireElement("model-wrap").hidden = !state.modelsByEngine[state.selectedEngine]?.length;
}
export function setAvailableEngines(engineNames, modelsByEngine) {
  state.modelsByEngine = modelsByEngine;
  state.availableEngines = engineNames;
  state.selectedEngine = engineNames[0] ?? "";
}
state.interactionMode = (() => {
  try {
    return localStorage.getItem(MODE_STORAGE_KEY) === "act" ? "act" : "chat";
  } catch {
    return "chat";
  }
})();
