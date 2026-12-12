import { createElement, requireElement } from "/static/dom.js";
import { ENGINE_ICONS, ENGINE_LABELS } from "/static/ask-markup.js";
import { setModelOptions, showActDefaults } from "/static/ask-menu.js";
import { askState, ELEMENT, requireDependencies, SELECTED_CLASS } from "/static/ask-state.js";

function createEngineButton(engineName: string, onPick: () => void): HTMLButtonElement {
  const selected = engineName === askState.selectedEngine;
  const label = ENGINE_LABELS[engineName] ?? engineName;
  const engineButton = createElement("button", `eng${selected ? ` ${SELECTED_CLASS}` : ""}`);
  engineButton.type = "button";
  engineButton.title = label;
  engineButton.setAttribute("role", "radio");
  engineButton.setAttribute("aria-checked", String(selected));
  const engineIcon = createElement("span");
  engineIcon.innerHTML = ENGINE_ICONS[engineName] ?? "";
  engineButton.append(engineIcon);
  if (selected) {
    engineButton.append(createElement("span", "", label));
  }
  engineButton.onclick = onPick;
  return engineButton;
}

function pickEngine(engineName: string): void {
  askState.selectedEngine = engineName;
  for (const boardView of requireDependencies().viewsByBoardId.values()) {
    boardView.session = "";
  }
  showEngine();
}

export function showEngine(): void {
  requireDependencies();
  requireElement(ELEMENT.engines).replaceChildren(
    ...askState.availableEngines.map((engineName) =>
      createEngineButton(engineName, () => pickEngine(engineName)),
    ),
  );
  const models = askState.modelsByEngine[askState.selectedEngine];
  setModelOptions(models ?? []);
  showActDefaults();
  requireElement(ELEMENT.modelWrap).hidden = !models?.length;
}

export function setAvailableEngines(
  engineNames: string[],
  modelsByEngine: Record<string, string[]>,
): void {
  askState.modelsByEngine = modelsByEngine;
  askState.availableEngines = engineNames;
  [askState.selectedEngine = ""] = engineNames;
}

export function showComposer(): void {
  const composer = requireElement(ELEMENT.input);
  if (composer instanceof HTMLTextAreaElement) {
    composer.placeholder = "Tell Alphonse Bot what to change on the board";
  }
  showActDefaults();
}
