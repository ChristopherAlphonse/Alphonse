import { createButton, createElement, requireElement } from "/static/lib/dom.js";
import { askState, SELECTED_CLASS } from "/static/ask/state.js";

type MenuOption = { value: string; label: string };

interface AskMenu {
  value: string;
  options: MenuOption[];
  placeholder: string;
  defaultLabel: string;
  render: () => void;
}

const MENU = { model: "model", effort: "effort" } as const;
const DEFAULT_LABEL = "Default";
const EFFORTS = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "xhigh", label: "Extra high" },
  { value: "max", label: "Max" },
];
/** The chat bar on claude runs cheap unless the user picks (the server does the same). Say so on the buttons. */
const CHEAP_ENGINE = "claude";
const ACT_MODEL = "haiku";
const ACT_EFFORT = "low";

const openMenuCloseCallbacks = new Set<() => void>();

export const hasOpenMenus = (): boolean => openMenuCloseCallbacks.size > 0;

/** Each callback removes itself from the set, so close from a copy. */
export function closeOpenMenus(): void {
  // oxlint-disable-next-line unicorn/no-useless-spread
  for (const closeCallback of [...openMenuCloseCallbacks]) {
    closeCallback();
  }
}

function createOptionButton(
  option: MenuOption,
  menu: AskMenu,
  onPick: () => void,
): HTMLButtonElement {
  const selected = option.value === menu.value;
  const optionButton = createButton("", `popitem${selected ? ` ${SELECTED_CLASS}` : ""}`, onPick);
  optionButton.setAttribute("role", "option");
  optionButton.setAttribute("aria-selected", String(selected));
  optionButton.append(
    createElement("span", "", option.label),
    createElement("span", "tick", selected ? "✓" : ""),
  );
  return optionButton;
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
      ...[{ value: "", label: menu.defaultLabel }, ...menu.options].map((option) =>
        createOptionButton(option, menu, () => {
          menu.value = option.value;
          render();
          closeMenu();
          onSelectionChange?.();
        }),
      ),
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

export const selectMenus = {
  model: createMenu(MENU.model, []),
  effort: createMenu(MENU.effort, EFFORTS, () => updateEffortBars()),
};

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

export function showActDefaults(): void {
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

export function setModelOptions(modelNames: string[]): void {
  selectMenus.model.options = modelNames.map((modelName) => ({
    value: modelName,
    label: modelName,
  }));
  if (!selectMenus.model.options.some((option) => option.value === selectMenus.model.value)) {
    selectMenus.model.value = "";
  }
}

updateEffortBars();
