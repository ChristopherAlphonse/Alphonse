import { createButton, createElement, noAutofill } from "/static/dom.js";
import { renderMarkdown } from "/static/markdown.js";
import { enhanceMermaid } from "/static/mermaid.js";
import { isRecord } from "/static/payloads.js";

export type Snapshot = { text: string; base: string };
export type SaveResult = { ok: true; base: string } | { ok: false; error: string };
/** What a page reload must bring back: the draft comment, comment threads, selection, scroll and unsaved edits. */
export type EditorState = {
  draft: string;
  hidden: boolean;
  lines: [number, number];
  threads: CommentThread[];
  unsaved: string | null;
  base: string;
  editorScroll: number;
  previewScroll: number;
};
export type EditorDependencies = {
  jobId: string;
  fileName: string;
  text: string;
  base: string;
  load: () => Promise<Snapshot | null>;
  save: (text: string, base: string) => Promise<SaveResult>;
  /** Sends a comment to the agent and resolves with its answer. */
  comment: (text: string) => Promise<string>;
  /** Leave the editor open as a tab and go back to the board. */
  back: () => void;
  /** The unsaved state changed, so the tab label should too. */
  changed: () => void;
  /** The editor was closed for good. */
  closed: () => void;
  /** Something worth remembering across a reload changed. */
  persist: () => void;
  /** The state saved before the last reload, if any. */
  initial?: EditorState | null;
  /** The job's pending human action (approve/unblock), or null when none. Read on every refresh. */
  action?: () => { label: string; run: () => Promise<void> } | null;
};

export type EditorHandle = {
  root: HTMLElement;
  dirty: () => boolean;
  state: () => EditorState;
  show: () => void;
  hide: () => void;
  /** Re-read the job's pending action and show or hide its header button. */
  refresh: () => void;
  /** Close it, asking first when there are unsaved edits. */
  requestClose: () => void;
};

export type CommentThread = {
  firstLine: number;
  lastLine: number;
  quote: string;
  note: string;
  answer: string;
};

interface EditorElements {
  root: HTMLDivElement;
  statusLabel: HTMLSpanElement;
  banner: HTMLDivElement;
  lineNumbers: HTMLDivElement;
  textArea: HTMLTextAreaElement;
  previewPane: HTMLDivElement;
  selectedRangeLabel: HTMLDivElement;
  selectedQuote: HTMLPreElement;
  commentInput: HTMLTextAreaElement;
  threadList: HTMLDivElement;
  fab: HTMLButtonElement;
}

const GUARDED_LINE_PATTERN = /^[A-Z]{3,}:.*$/gm;
const GUARDED_LINE_START_PATTERN = /^[A-Z]{3,}:/;
const SCROLL_LEADER_MS = 100;
const CLICK_TEXT_LENGTH = 80;
const LINE_MATCH_LENGTH = 40;
const FILE_POLL_INTERVAL_MS = 3000;
const PREVIEW_DEBOUNCE_MS = 150;
const MAX_QUOTE_LENGTH = 600;

/** The text sent to the agent. The quote is the anchor; the line range is a hint that can drift after an edit. */
function buildCommentText(
  jobId: string,
  fileName: string,
  firstLine: number,
  lastLine: number,
  quotedText: string,
  noteText: string,
): string {
  return [
    `Comment on .planning/alphonse/jobs/${jobId}/${fileName}, lines ${formatLineRange(firstLine, lastLine)} (job ${jobId}):`,
    `> ${quotedText}`,
    noteText,
    "Re-find the quoted text in the file before acting, because line numbers may have moved.",
  ].join("\n");
}

function guardedLines(text: string): string[] {
  return text.match(GUARDED_LINE_PATTERN) ?? [];
}

function lineCount(text: string): number {
  return text.split("\n").length;
}

function formatLineRange(firstLine: number, lastLine: number): string {
  return firstLine === lastLine ? `${firstLine}` : `${firstLine}-${lastLine}`;
}

/** Offset of the first character of a 1-based line; the end of the text when the line is past the last one. */
function lineStartOffset(text: string, lineNumber: number): number {
  let offset = 0;
  for (let line = 1; line < lineNumber; line++) {
    const newline = text.indexOf("\n", offset);
    if (newline < 0) {
      return text.length;
    }
    offset = newline + 1;
  }
  return offset;
}

/** Offset just past the last character of a line, before its newline. */
function lineEndOffset(text: string, lineNumber: number): number {
  const newline = text.indexOf("\n", lineStartOffset(text, lineNumber));
  return newline < 0 ? text.length : newline;
}

function lineAtPosition(text: string, position: number): number {
  return text.slice(0, position).split("\n").length;
}

function buildEditorElements(
  config: EditorDependencies,
  onSendComment: () => void,
): EditorElements {
  const root = createElement("div", "ed edside-off");
  root.hidden = true;
  const statusLabel = createElement("span", "edstate");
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
  const commentInput = createElement("textarea");
  commentInput.placeholder = "Say what should change in these lines";
  commentInput.rows = 4;
  commentInput.spellcheck = false;
  noAutofill(commentInput);
  const sendRow = createElement("div", "edsend");
  sendRow.append(
    createElement("span", "edhint", "Cmd+Enter sends. Unsaved edits are saved first."),
    createButton("Send to agent", "go", onSendComment),
  );
  const composer = createElement("div", "edcompose");
  const composeHead = createElement("div", "edhrow");
  composeHead.append(createElement("div", "edh", "Comment on selection"));
  composer.append(composeHead, selectedRangeLabel, selectedQuote, commentInput, sendRow);
  const threadList = createElement("div", "edthreads");
  const sidebar = createElement("aside", "edside");
  const dismissBtn = createButton("×", "ed-dismiss", () => {
    root.classList.add("edside-off");
    config.persist();
  });
  dismissBtn.setAttribute("aria-label", "Close");
  sidebar.append(dismissBtn, composer, threadList);
  main.append(sidebar);
  const fab = createElement("button", "ed-fab");
  fab.type = "button";
  fab.setAttribute("aria-label", "Comment on this file");
  fab.title = "Comment on this file";
  fab.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
  root.append(banner, main);
  return {
    root,
    statusLabel,
    banner,
    lineNumbers,
    textArea,
    previewPane,
    selectedRangeLabel,
    selectedQuote,
    commentInput,
    threadList,
    fab,
  };
}

function createThreadCard(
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

/** One editor's state and behavior. Each method stays small; `openEditor` only starts the session. */
class EditorSession {
  private readonly dependencies: EditorDependencies;
  private readonly elements: EditorElements;
  private readonly root: HTMLDivElement;
  private readonly statusLabel: HTMLSpanElement;
  private readonly actionButton = createButton("", "go");
  private scrollLeader: HTMLElement | null = null;
  private scrollLeaderTimeoutId = 0;
  private readonly banner: HTMLDivElement;
  private readonly lineNumbers: HTMLDivElement;
  private readonly textArea: HTMLTextAreaElement;
  private readonly previewPane: HTMLDivElement;
  private readonly selectedRangeLabel: HTMLDivElement;
  private readonly selectedQuote: HTMLPreElement;
  private readonly commentInput: HTMLTextAreaElement;
  private readonly threadList: HTMLDivElement;
  private readonly commentThreads: CommentThread[] = [];
  private base: string;
  private savedText: string;
  private selectedLines: [number, number] = [1, 1];
  private selectionAnchorLine = 1;
  private visibleLineCount = 0;
  private wasDirty = false;
  private isClosed = false;
  private isSaving = false;
  private previewTimeoutId = 0;
  private filePollIntervalId = 0;
  private pendingScroll: [number, number] = [0, 0];

  constructor(dependencies: EditorDependencies) {
    this.dependencies = dependencies;
    this.base = dependencies.base;
    this.savedText = dependencies.text;
    this.elements = buildEditorElements(dependencies, () => void this.sendCommentToAgent());
    this.root = this.elements.root;
    this.statusLabel = this.elements.statusLabel;
    this.banner = this.elements.banner;
    this.lineNumbers = this.elements.lineNumbers;
    this.textArea = this.elements.textArea;
    this.previewPane = this.elements.previewPane;
    this.selectedRangeLabel = this.elements.selectedRangeLabel;
    this.selectedQuote = this.elements.selectedQuote;
    this.commentInput = this.elements.commentInput;
    this.threadList = this.elements.threadList;
    this.restoreState(dependencies.initial);
    this.wireHeader();
    this.refreshAction();
    this.wireEvents();
    this.startFilePoll();
    document.body.append(this.root, this.elements.fab);
    this.elements.fab.onclick = () => {
      if (this.root.classList.contains("edside-off")) {
        this.openCommentPane();
      } else {
        this.root.classList.add("edside-off");
        this.dependencies.persist();
      }
    };
    this.schedulePreview();
    this.renderStatus();
    this.selectLineRange(this.selectedLines[0], this.selectedLines[1], false);
  }

  state(): EditorState {
    return {
      draft: this.commentInput.value,
      hidden: this.root.classList.contains("edside-off"),
      lines: this.selectedLines,
      threads: this.commentThreads,
      unsaved: this.isDirty() ? this.textArea.value : null,
      base: this.base,
      editorScroll: this.root.hidden ? this.pendingScroll[0] : this.textArea.scrollTop,
      previewScroll: this.root.hidden ? this.pendingScroll[1] : this.previewPane.scrollTop,
    };
  }

  private restoreState(saved: EditorState | null | undefined): void {
    if (!saved) {
      return;
    }
    // Edits made against an older version of the file are dropped: saving them would be refused anyway.
    if (saved.unsaved !== null && saved.base === this.base) {
      this.textArea.value = saved.unsaved;
    }
    this.commentInput.value = saved.draft;
    // The comment pane is hidden by default and opens only when lines are selected.
    this.root.classList.add("edside-off");
    this.selectedLines = saved.lines;
    this.selectionAnchorLine = saved.lines[0];
    for (const thread of saved.threads) {
      this.commentThreads.push({
        ...thread,
        answer: thread.answer || "No answer arrived before the page reloaded.",
      });
    }
    this.pendingScroll = [saved.editorScroll, saved.previewScroll];
    this.renderThreads();
  }

  handle(): EditorHandle {
    return {
      root: this.root,
      dirty: () => this.isDirty(),
      state: () => this.state(),
      requestClose: () => this.requestEditorClose(),
      refresh: () => this.refreshAction(),
      hide: () => {
        this.root.hidden = true;
      },
      show: () => {
        this.root.hidden = false;
        this.textArea.scrollTop = this.pendingScroll[0];
        this.previewPane.scrollTop = this.pendingScroll[1];
        this.textArea.focus({ preventScroll: true });
      },
    };
  }

  // shortcut: matches by scroll fraction, not by line, so a tall image or diagram drifts; upgrade to heading anchors if it bothers.
  private followScroll(source: HTMLElement, target: HTMLElement): void {
    if (this.scrollLeader !== null && this.scrollLeader !== source) {
      return; // this event is the echo of our own write to the other pane
    }
    this.scrollLeader = source;
    window.clearTimeout(this.scrollLeaderTimeoutId);
    this.scrollLeaderTimeoutId = window.setTimeout(
      () => (this.scrollLeader = null),
      SCROLL_LEADER_MS,
    );
    const sourceRange = source.scrollHeight - source.clientHeight;
    const targetRange = target.scrollHeight - target.clientHeight;
    target.scrollTop = sourceRange > 0 ? (source.scrollTop / sourceRange) * targetRange : 0;
  }

  private refreshAction(): void {
    const pending = this.dependencies.action?.() ?? null;
    this.actionButton.hidden = pending === null;
    this.actionButton.textContent = pending?.label ?? "";
    this.actionButton.onclick = pending ? () => void pending.run() : null;
  }

  private wireHeader(): void {
    const header = createElement("div", "edhead");
    header.append(
      createButton("← Board", "", () => this.dependencies.back()),
      createElement("b", "edname", this.dependencies.fileName),
      this.statusLabel,
      createElement("span", "grow"),
      this.actionButton,
      createButton("Save", "go", () => void this.saveFile()),
      createButton("Close", "", () => this.requestEditorClose()),
    );
    this.root.prepend(header);
  }

  private wireEvents(): void {
    this.textArea.addEventListener("input", () => {
      this.syncSelectionFromCaret();
      this.renderStatus();
      this.schedulePreview();
    });
    for (const eventName of ["click", "keyup", "select"]) {
      this.textArea.addEventListener(eventName, () => this.syncSelectionFromCaret());
    }
    this.textArea.addEventListener("scroll", () => {
      this.lineNumbers.scrollTop = this.textArea.scrollTop;
      this.followScroll(this.textArea, this.previewPane);
      this.dependencies.persist();
    });
    this.previewPane.addEventListener("scroll", () => {
      this.followScroll(this.previewPane, this.textArea);
      this.dependencies.persist();
    });
    this.previewPane.addEventListener("click", (event) => {
      // Close comment pane when clicking outside a selection (no drag).
      const sel = window.getSelection();
      if (sel?.isCollapsed && !this.root.classList.contains("edside-off")) {
        this.root.classList.add("edside-off");
        this.dependencies.persist();
      }
      // Find the closest text from the clicked element, match it to a markdown line,
      // position the textarea caret there, and focus it so typing works immediately.
      const el = event.target instanceof HTMLElement ? event.target : null;
      const clickedText = el?.textContent.trim().slice(0, CLICK_TEXT_LENGTH) ?? "";
      if (clickedText) {
        const lines = this.textArea.value.split("\n");
        const idx = lines.findIndex(
          (line) =>
            line.includes(clickedText) ||
            clickedText.includes(line.trim().slice(0, LINE_MATCH_LENGTH)),
        );
        if (idx >= 0) {
          const offset = lineStartOffset(this.textArea.value, idx + 1);
          this.textArea.setSelectionRange(offset, offset);
        }
      }
      this.textArea.focus({ preventScroll: true });
    });
    this.previewPane.addEventListener("mouseup", () => {
      const sel = window.getSelection();
      const text = !sel || sel.isCollapsed ? "" : sel.toString().trim();
      const inside = (node: Node | null) => node != null && this.previewPane.contains(node);
      const captured = sel && text && inside(sel.anchorNode) && inside(sel.focusNode) ? text : "";
      if (captured) {
        setTimeout(() => {
          this.selectedQuote.textContent = captured.slice(0, MAX_QUOTE_LENGTH);
          this.selectedRangeLabel.textContent = this.dependencies.fileName;
          this.openCommentPane();
        }, 0);
      }
    });
    this.commentInput.addEventListener("input", () => this.dependencies.persist());
    this.lineNumbers.addEventListener("click", (event) => this.handleLineClick(event));
    this.commentInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        void this.sendCommentToAgent();
      }
    });
    this.root.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "s") {
        event.preventDefault();
        void this.saveFile();
      }
      if (event.key === "Escape" && !this.root.classList.contains("edside-off")) {
        event.preventDefault();
        this.root.classList.add("edside-off");
        this.textArea.focus({ preventScroll: true });
        this.dependencies.persist();
      }
    });
  }

  private handleLineClick(event: MouseEvent): void {
    const lineNumber = Number(
      (event.target instanceof HTMLElement ? event.target.dataset["n"] : undefined) ?? 0,
    );
    if (!lineNumber) {
      return;
    }
    this.selectLineRange(event.shiftKey ? this.selectionAnchorLine : lineNumber, lineNumber, true);
    if (!event.shiftKey) {
      this.selectionAnchorLine = lineNumber;
    }
  }

  private quoteForLines(firstLine: number, lastLine: number): string {
    return this.textArea.value
      .split("\n")
      .slice(firstLine - 1, lastLine)
      .join("\n");
  }

  private hasCommentOnLine(lineNumber: number): boolean {
    return this.commentThreads.some(
      (thread) => lineNumber >= thread.firstLine && lineNumber <= thread.lastLine,
    );
  }

  private isDirty(): boolean {
    return this.textArea.value !== this.savedText;
  }

  private createLineButtons(): HTMLButtonElement[] {
    const lockedAtOpen = new Set(
      this.savedText
        .split("\n")
        .flatMap((line, index) => (GUARDED_LINE_START_PATTERN.test(line) ? [index + 1] : [])),
    );
    return Array.from({ length: lineCount(this.textArea.value) }, (_, index) => {
      const lineButton = createButton(String(index + 1), "ln");
      lineButton.dataset["n"] = String(index + 1);
      if (lockedAtOpen.has(index + 1)) {
        lineButton.classList.add("lock");
        lineButton.title = "This line steers the board and cannot be changed here";
      }
      return lineButton;
    });
  }

  private renderLineNumbers(): void {
    const currentLineCount = lineCount(this.textArea.value);
    if (currentLineCount !== this.visibleLineCount) {
      this.visibleLineCount = currentLineCount;
      this.lineNumbers.replaceChildren(...this.createLineButtons());
    }
    for (const lineButton of this.lineNumbers.children) {
      const lineNumber = Number(
        lineButton instanceof HTMLElement ? lineButton.dataset["n"] : undefined,
      );
      lineButton.classList.toggle(
        "on",
        lineNumber >= this.selectedLines[0] && lineNumber <= this.selectedLines[1],
      );
      lineButton.classList.toggle("cmt", this.hasCommentOnLine(lineNumber));
    }
    const [firstLine, lastLine] = this.selectedLines;
    this.selectedRangeLabel.textContent = `${this.dependencies.fileName}:${formatLineRange(firstLine, lastLine)}`;
    this.selectedQuote.textContent = this.quoteForLines(firstLine, lastLine);
    this.dependencies.persist();
  }

  private openCommentPane(): void {
    if (!this.root.classList.contains("edside-off")) {
      return;
    }
    this.root.classList.remove("edside-off");
    this.dependencies.persist();
  }

  private renderThreads(): void {
    this.threadList.replaceChildren(
      ...this.commentThreads.map((thread) =>
        createThreadCard(thread, this.dependencies.fileName, (firstLine, lastLine) => {
          this.selectLineRange(firstLine, lastLine, true);
        }),
      ),
    );
    this.renderLineNumbers();
  }

  private renderStatus(text = ""): void {
    this.statusLabel.textContent = text || (this.isDirty() ? "Unsaved changes" : "Saved");
    this.statusLabel.classList.toggle("dirty", this.isDirty());
    this.renderLineNumbers();
    if (this.isDirty() !== this.wasDirty) {
      this.wasDirty = this.isDirty();
      this.dependencies.changed();
    }
  }

  private renderPreview(): void {
    const page = renderMarkdown(this.textArea.value);
    void enhanceMermaid(page);
    this.previewPane.replaceChildren(page);
  }

  private schedulePreview(): void {
    window.clearTimeout(this.previewTimeoutId);
    this.previewTimeoutId = window.setTimeout(() => this.renderPreview(), PREVIEW_DEBOUNCE_MS);
  }

  private selectLineRange(firstLine: number, lastLine: number, focus: boolean): void {
    this.selectedLines = [Math.min(firstLine, lastLine), Math.max(firstLine, lastLine)];
    if (focus) {
      const [selectedStart, selectedEnd] = this.selectedLines;
      this.textArea.setSelectionRange(
        lineStartOffset(this.textArea.value, selectedStart),
        lineEndOffset(this.textArea.value, selectedEnd),
      );
      this.textArea.focus({ preventScroll: true });
      this.openCommentPane();
    }
    this.renderLineNumbers();
  }

  private syncSelectionFromCaret(): void {
    const start = this.textArea.selectionStart;
    const end = this.textArea.selectionEnd;
    const last = end > start && this.textArea.value[end - 1] === "\n" ? end - 1 : end;
    this.selectedLines = [
      lineAtPosition(this.textArea.value, start),
      lineAtPosition(this.textArea.value, last),
    ];
    this.selectionAnchorLine = this.selectedLines[0];
    if (start !== end) {
      this.openCommentPane();
    }
    this.renderLineNumbers();
  }

  private showMessageBanner(text: string, ...actions: HTMLButtonElement[]): void {
    this.banner.replaceChildren(createElement("span", "", text), ...actions);
    this.banner.hidden = false;
  }

  private replaceFileContents(snapshot: Snapshot): void {
    this.textArea.value = snapshot.text;
    this.savedText = snapshot.text;
    this.base = snapshot.base;
    this.banner.hidden = true;
    this.visibleLineCount = 0;
    this.schedulePreview();
    this.renderStatus();
  }

  private async saveFile(): Promise<void> {
    const text = this.textArea.value;
    if (!this.isDirty() || this.isSaving) {
      return; // a second save against the same base would be refused as a conflict
    }
    if (guardedLines(text).join("\n") !== guardedLines(this.savedText).join("\n")) {
      this.showMessageBanner(
        "Lines like STATUS: and VERDICT: steer the board. Put them back to save.",
      );
      return;
    }
    this.isSaving = true;
    try {
      const result = await this.dependencies.save(text, this.base);
      if (!result.ok) {
        this.showMessageBanner(result.error);
        return;
      }
      this.savedText = text;
      this.base = result.base;
      this.banner.hidden = true;
      this.visibleLineCount = 0;
      this.renderStatus("Saved");
    } finally {
      this.isSaving = false;
    }
  }

  private async sendCommentToAgent(): Promise<void> {
    const text = this.commentInput.value.trim();
    if (!text) {
      return;
    }
    if (this.isDirty()) {
      await this.saveFile();
    }
    if (this.isDirty()) {
      return;
    }
    const [firstLine, lastLine] = this.selectedLines;
    const quotedText = this.quoteForLines(firstLine, lastLine)
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, MAX_QUOTE_LENGTH);
    const thread: CommentThread = {
      firstLine,
      lastLine,
      quote: quotedText,
      note: text,
      answer: "",
    };
    this.commentThreads.unshift(thread);
    this.commentInput.value = "";
    this.dependencies.persist();
    this.renderThreads();
    const commentText = buildCommentText(
      this.dependencies.jobId,
      this.dependencies.fileName,
      firstLine,
      lastLine,
      quotedText,
      text,
    );
    try {
      thread.answer = await this.dependencies.comment(commentText);
    } catch {
      thread.answer = "The agent did not answer.";
    }
    this.renderThreads();
  }

  private startFilePoll(): void {
    this.filePollIntervalId = window.setInterval(() => void this.pollFile(), FILE_POLL_INTERVAL_MS);
  }

  private hasClosed(): boolean {
    return this.isClosed; // read through a method: the flag can flip while pollFile awaits
  }

  private async pollFile(): Promise<void> {
    if (this.hasClosed()) {
      return;
    }
    const snapshot = await this.dependencies.load();
    if (this.hasClosed() || !snapshot || snapshot.base === this.base) {
      return;
    }
    if (this.isDirty()) {
      this.showMessageBanner(
        "The file changed on disk. Saving will be refused until you reload.",
        createButton("Reload and discard mine", "", () => this.replaceFileContents(snapshot)),
      );
      return;
    }
    this.replaceFileContents(snapshot);
    this.renderStatus("Updated by the agent");
  }

  private closeEditor(): void {
    this.isClosed = true;
    window.clearTimeout(this.previewTimeoutId);
    window.clearInterval(this.filePollIntervalId);
    this.root.remove();
    this.elements.fab.remove();
    this.dependencies.closed();
  }

  private requestEditorClose(): void {
    if (!this.isDirty()) {
      this.closeEditor();
      return;
    }
    this.showMessageBanner(
      "You have unsaved changes.",
      createButton("Discard and close", "", () => this.closeEditor()),
      createButton("Keep editing", "", () => {
        this.banner.hidden = true;
      }),
    );
  }
}

const isLineNumber = (value: unknown): value is number =>
  Number.isInteger(value) && Number(value) >= 1;
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

function parseThread(raw: unknown): CommentThread | null {
  if (!isRecord(raw)) {
    return null;
  }
  const { firstLine, lastLine, quote, note, answer } = raw;
  if (
    !isLineNumber(firstLine) ||
    !isLineNumber(lastLine) ||
    typeof quote !== "string" ||
    typeof note !== "string" ||
    typeof answer !== "string"
  ) {
    return null;
  }
  return { firstLine, lastLine, quote, note, answer };
}

/** The saved editor state from localStorage, or null when it is not the shape this page writes. */
export function parseEditorState(raw: unknown): EditorState | null {
  if (!isRecord(raw)) {
    return null;
  }
  const { draft, hidden, lines, threads, unsaved, base, editorScroll, previewScroll } = raw;
  if (
    typeof draft !== "string" ||
    typeof hidden !== "boolean" ||
    !Array.isArray(lines) ||
    !isLineNumber(lines[0]) ||
    !isLineNumber(lines[1]) ||
    !Array.isArray(threads) ||
    (unsaved !== null && typeof unsaved !== "string") ||
    typeof base !== "string" ||
    !isFiniteNumber(editorScroll) ||
    !isFiniteNumber(previewScroll)
  ) {
    return null;
  }
  return {
    draft,
    hidden,
    lines: [lines[0], lines[1]],
    threads: threads.map(parseThread).filter((thread): thread is CommentThread => thread !== null),
    unsaved,
    base,
    editorScroll,
    previewScroll,
  };
}

/** A line-numbered text editor for one job file, with the rendered file beside it and comments tied to line ranges. It lives in a tab. */
export function openEditor(dependencies: EditorDependencies): EditorHandle {
  return new EditorSession(dependencies).handle();
}
