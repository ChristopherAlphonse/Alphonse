export type Snapshot = { text: string; base: string };
type SaveResult = { ok: true; base: string } | { ok: false; error: string };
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
  readOnly?: boolean;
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

export type EditorApi = Omit<EditorHandle, "root">;
