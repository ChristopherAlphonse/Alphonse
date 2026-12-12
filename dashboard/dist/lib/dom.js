// Generated from lib/dom.ts by scripts/build-dashboard.ts. Do not edit.
export function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text != null) {
    element.textContent = text;
  }
  return element;
}
export function createChip(text, className = "") {
  return createElement("span", `chip ${className}`, text);
}
export function requireElement(id) {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`missing element #${id}`);
  }
  return element;
}
export function requireButton(id) {
  const element = requireElement(id);
  if (!(element instanceof HTMLButtonElement)) {
    throw new Error(`#${id} is not a button`);
  }
  return element;
}
export function createButton(label, className, onClick) {
  const button = createElement("button", className, label);
  button.type = "button";
  button.onclick = onClick ?? null;
  return button;
}
export function noAutofill(field) {
  field.autocomplete = "off";
  field.setAttribute("autocorrect", "off");
  field.setAttribute("autocapitalize", "off");
  field.setAttribute("data-1p-ignore", "");
  field.setAttribute("data-lpignore", "true");
  field.setAttribute("data-form-type", "other");
}
export function createChipRow(...chips) {
  const row = createElement("div", "row");
  row.append(...chips);
  return row;
}
const SVG_NS = "http://www.w3.org/2000/svg";
export function createIcon(paths) {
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
