export function createElement<Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  className?: string,
  text?: string | null,
): HTMLElementTagNameMap[Tag] {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text != null) {
    element.textContent = text;
  }
  return element;
}

export function createChip(text: string, className = ""): HTMLSpanElement {
  return createElement("span", `chip ${className}`, text);
}

export function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`missing element #${id}`);
  }
  return element;
}

export function requireButton(id: string): HTMLButtonElement {
  const element = requireElement(id);
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`#${id} is not a button`);
  }
  return element;
}

export function createButton(
  label: string,
  className: string,
  onClick?: () => void,
): HTMLButtonElement {
  const button = createElement("button", className, label);
  button.type = "button";
  button.onclick = onClick ?? null;
  return button;
}

/** Tell Safari and password managers this field is free text, never a login. */
export function noAutofill(field: HTMLTextAreaElement): void {
  field.autocomplete = "off";
  field.setAttribute("autocorrect", "off");
  field.setAttribute("autocapitalize", "off");
  field.setAttribute("data-1p-ignore", "");
  field.setAttribute("data-lpignore", "true");
  field.setAttribute("data-form-type", "other");
}

export function createChipRow(...chips: HTMLElement[]): HTMLDivElement {
  const row = createElement("div", "row");
  row.append(...chips);
  return row;
}

const SVG_NS = "http://www.w3.org/2000/svg";

export function createIcon(paths: readonly string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const pathData of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", pathData);
    svg.append(path);
  }
  return svg;
}
