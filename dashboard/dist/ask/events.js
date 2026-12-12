// Generated from ask/events.ts by scripts/build-dashboard.ts. Do not edit.
import { requireElement } from "/static/lib/dom.js";
import { wireCompact } from "/static/ask/compact.js";
import { closeOpenMenus, hasOpenMenus } from "/static/ask/menu.js";
import { ELEMENT, setDependencies } from "/static/ask/state.js";
import { requestAnswer } from "/static/ask/transport.js";
function wireSheet() {
  requireElement(ELEMENT.history).onclick = () => {
    const sheet = requireElement(ELEMENT.sheet);
    sheet.hidden = !sheet.hidden;
    sheet.scrollTop = sheet.scrollHeight;
  };
  requireElement(ELEMENT.close).onclick = () => {
    requireElement(ELEMENT.sheet).hidden = true;
  };
}
function wireComposer() {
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
    requestAnswer(question);
  };
}
function wireDismissal() {
  document.addEventListener("pointerdown", (event) => {
    if (!(event.target instanceof HTMLElement) || !event.target.closest(".menu")) {
      closeOpenMenus();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") {
      return;
    }
    if (hasOpenMenus()) {
      closeOpenMenus();
      return;
    }
    requireElement(ELEMENT.sheet).hidden = true;
  });
}
export function initializeAsk(newDependencies) {
  setDependencies(newDependencies);
  wireCompact();
  wireSheet();
  wireComposer();
  wireDismissal();
}
