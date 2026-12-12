export type Snapshot = { text: string; base: string };
export type SaveResult = { ok: true; base: string } | { ok: false; error: string };
export type LineRange = [number, number];
export type ScrollPair = [number, number];

export type CommentThread = {
  firstLine: number;
  lastLine: number;
  quote: string;
  note: string;
  answer: string;
};

export type EditorState = {
  draft: string;
  hidden: boolean;
  lines: LineRange;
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
  comment: (text: string) => Promise<string>;
  back: () => void;
  changed: () => void;
  closed: () => void;
  persist: () => void;
  initial?: EditorState | null;
  action?: () => { label: string; run: () => Promise<void> } | null;
};

export type EditorHandle = {
  root: HTMLElement;
  dirty: () => boolean;
  state: () => EditorState;
  show: () => void;
  hide: () => void;
  refresh: () => void;
  requestClose: () => void;
};

export interface EditorElements {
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

/** Everything one open editor mutates. The editor-*.ts modules each own one concern and share this object. */
export type EditorContext = {
  deps: EditorDependencies;
  els: EditorElements;
  actionButton: HTMLButtonElement;
  threads: CommentThread[];
  base: string;
  savedText: string;
  selectedLines: LineRange;
  anchorLine: number;
  visibleLineCount: number;
  wasDirty: boolean;
  closed: boolean;
  saving: boolean;
  previewTimer: number;
  pollTimer: number;
  pendingScroll: ScrollPair;
};
