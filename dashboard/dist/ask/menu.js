// Generated from ask/menu.ts by scripts/build-dashboard.ts. Do not edit.
import { createButton, createElement, requireElement } from "/static/lib/dom.js";
import { askState, SELECTED_CLASS } from "/static/ask/state.js";
const MENU = { model: "model", effort: "effort" };
const DEFAULT_LABEL = "Default";
const EFFORTS = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
  { value: "max", label: "Max" }
];
const CHEAP_ENGINE = "claude";
const ACT_MODEL = "haiku";
const ACT_EFFORT = "low";
const openMenuCloseCallbacks = new Set;
export const hasOpenMenus = () => openMenuCloseCallbacks.size > 0;
export function closeOpenMenus() {
  for (const closeCallback of [...openMenuCloseCallbacks]) {
    closeCallback();
  }
}
function createOptionButton(option, menu, onPick) {
  const selected = option.value === menu.value;
  const optionButton = createButton("", `popitem${selected ? ` ${SELECTED_CLASS}` : ""}`, onPick);
  optionButton.setAttribute("role", "option");
  optionButton.setAttribute("aria-selected", String(selected));
  optionButton.append(createElement("span", "", option.label), createElement("span", "tick", selected ? "✓" : ""));
  return optionButton;
}
function createMenu(menuId, options, onSelectionChange) {
  const triggerButton = requireElement(`${menuId}-btn`);
  const popup = requireElement(`${menuId}-pop`);
  const label = requireElement(`${menuId}-label`);
  const menu = {
    value: "",
    options,
    placeholder: menuId,
    defaultLabel: DEFAULT_LABEL,
    render
  };
  const closeMenu = () => {
    popup.hidden = true;
    triggerButton.setAttribute("aria-expanded", "false");
    openMenuCloseCallbacks.delete(closeMenu);
  };
  function render() {
    const currentOption = menu.options.find((option) => option.value === menu.value);
    label.textContent = currentOption && menu.value ? currentOption.label : menu.placeholder;
    popup.replaceChildren(...[{ value: "", label: menu.defaultLabel }, ...menu.options].map((option) => createOptionButton(option, menu, () => {
      menu.value = option.value;
      render();
      closeMenu();
      onSelectionChange?.();
    })));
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
export const selectMenus = {
  model: createMenu(MENU.model, []),
  effort: createMenu(MENU.effort, EFFORTS, () => updateEffortBars())
};
function updateEffortBars() {
  const effective = selectMenus.effort.value || (selectMenus.effort.placeholder === ACT_EFFORT ? ACT_EFFORT : "");
  const bars = document.querySelectorAll("#effort-icon .b");
  const barCount = Math.min(EFFORTS.findIndex((effort) => effort.value === effective) + 1, bars.length);
  for (const [index, bar] of bars.entries()) {
    bar.classList.toggle(SELECTED_CLASS, index < barCount);
  }
}
export function showActDefaults() {
  const cheap = askState.selectedEngine === CHEAP_ENGINE;
  const shownModel = cheap ? ACT_MODEL : "";
  selectMenus.model.placeholder = shownModel || MENU.model;
  selectMenus.model.defaultLabel = shownModel ? `${DEFAULT_LABEL} (${shownModel})` : DEFAULT_LABEL;
  selectMenus.effort.placeholder = cheap ? ACT_EFFORT : MENU.effort;
  selectMenus.effort.defaultLabel = cheap ? `${DEFAULT_LABEL} (${ACT_EFFORT})` : DEFAULT_LABEL;
  selectMenus.model.render();
  selectMenus.effort.render();
  updateEffortBars();
}
export function setModelOptions(modelNames) {
  selectMenus.model.options = modelNames.map((modelName) => ({
    value: modelName,
    label: modelName
  }));
  if (!selectMenus.model.options.some((option) => option.value === selectMenus.model.value)) {
    selectMenus.model.value = "";
  }
}
updateEffortBars();
