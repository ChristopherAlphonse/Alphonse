import { createButton, createElement, noAutofill } from "/static/lib/dom.js";
import { formatLineRange, guardedLineNumbers, lineCount } from "/static/editor/lines.js";
import {
  COMMENT_HINT,
  COMMENT_PLACEHOLDER,
  FAB_ICON,
  FAB_LABEL,
  SIDE_OFF_CLASS,
} from "/static/editor/markup.js";
import type { CommentThread, EditorDependencies, EditorElements } from "/static/editor/types.js";

const LOCKED_LINE_TITLE = "This line steers the board and cannot be changed here";
const COMMENT_ROWS = 4;

function buildFab(): HTMLButtonElement {
  const fab = createElement("button", "ed-fab");
  fab.type = "button";
  fab.setAttribute("aria-label", FAB_LABEL);
  fab.title = FAB_LABEL;
  fab.innerHTML = FAB_ICON;
  return fab;
}

function buildCommentInput(): HTMLTextAreaElement {
  const commentInput = createElement("textarea");
  commentInput.placeholder = COMMENT_PLACEHOLDER;
  commentInput.rows = COMMENT_ROWS;
  commentInput.spellcheck = false;
  noAutofill(commentInput);
  return commentInput;
}

function buildComposer(
  selectedRangeLabel: HTMLElement,
  selectedQuote: HTMLElement,
  commentInput: HTMLTextAreaElement,
  onSendComment: () => void,
): HTMLDivElement {
  const sendRow = createElement("div", "edsend");
  sendRow.append(
    createElement("span", "edhint", COMMENT_HINT),
    createButton("Send to agent", "go", onSendComment),
  );
  const composeHead = createElement("div", "edhrow");
  composeHead.append(createElement("div", "edh", "Comment on selection"));
  const composer = createElement("div", "edcompose");
  composer.append(composeHead, selectedRangeLabel, selectedQuote, commentInput, sendRow);
  return composer;
}

export function buildEditorElements(
  config: EditorDependencies,
  onSendComment: () => void,
): EditorElements {
  const root = createElement("div", `ed ${SIDE_OFF_CLASS}`);
  root.hidden = true;
  const banner = createElement("div", "edbanner");
  banner.hidden = true;
  const previewPane = createElement("div", "edprev");
  previewPane.setAttribute("aria-hidden", "true");
  const textArea = createElement("textarea");
  textArea.wrap = "off";
  textArea.spellcheck = false;
  noAutofill(textArea);
  textArea.value = config.text;
  const lineNumbers = createElement("div", "gutter");
  const wrap = createElement("div", "edwrap");
  wrap.append(lineNumbers, textArea);
  const main = createElement("div", "edmain");
  main.append(previewPane, wrap);

  const selectedRangeLabel = createElement("div", "edref");
  const selectedQuote = createElement("pre", "edpick");
  const commentInput = buildCommentInput();
  const threadList = createElement("div", "edthreads");
  const dismissBtn = createButton("×", "ed-dismiss", () => {
    root.classList.add(SIDE_OFF_CLASS);
    config.persist();
  });
  dismissBtn.setAttribute("aria-label", "Close");
  const sidebar = createElement("aside", "edside");
  sidebar.append(
    dismissBtn,
    buildComposer(selectedRangeLabel, selectedQuote, commentInput, onSendComment),
    threadList,
  );
  main.append(sidebar);
  root.append(banner, main);
  return {
    root,
    statusLabel: createElement("span", "edstate"),
    banner,
    lineNumbers,
    textArea,
    previewPane,
    selectedRangeLabel,
    selectedQuote,
    commentInput,
    threadList,
    fab: buildFab(),
  };
}

export function buildHeader(
  deps: EditorDependencies,
  statusLabel: HTMLElement,
  actionButton: HTMLElement,
  onSave: () => void,
  onClose: () => void,
): HTMLDivElement {
  const header = createElement("div", "edhead");
  header.append(
    createButton("← Board", "", () => deps.back()),
    createElement("b", "edname", deps.fileName),
    statusLabel,
    createElement("span", "grow"),
    actionButton,
    createButton("Save", "go", onSave),
    createButton("Close", "", onClose),
  );
  return header;
}

export function createThreadCard(
  thread: CommentThread,
  fileName: string,
  onJump: (firstLine: number, lastLine: number) => void,
): HTMLDivElement {
  const card = createElement("div", "edthread");
  const jump = createButton(
    `${fileName}:${formatLineRange(thread.firstLine, thread.lastLine)}`,
    "edjump",
    () => {
      onJump(thread.firstLine, thread.lastLine);
    },
  );
  card.append(
    jump,
    createElement("div", "edq", thread.quote),
    createElement("div", "edn", thread.note),
    createElement("div", "eda", thread.answer || "Asking the agent..."),
  );
  return card;
}

/** Locks come from the text as opened, so typing a STATUS: line later does not lock it. */
export function createLineButtons(currentText: string, textAtOpen: string): HTMLButtonElement[] {
  const lockedAtOpen = guardedLineNumbers(textAtOpen);
  return Array.from({ length: lineCount(currentText) }, (_, index) => {
    const lineNumber = index + 1;
    const lineButton = createButton(String(lineNumber), "ln");
    lineButton.dataset["n"] = String(lineNumber);
    if (lockedAtOpen.has(lineNumber)) {
      lineButton.classList.add("lock");
      lineButton.title = LOCKED_LINE_TITLE;
    }
    return lineButton;
  });
}
