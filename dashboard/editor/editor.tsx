import {
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type Ref,
} from "react";
import { Icon } from "@/components/icon.tsx";
import { Banner, type BannerAction, type BannerMessage } from "@/editor/banner.tsx";
import { CommentPane, type ThreadEntry } from "@/editor/comment-pane.tsx";
import { Gutter } from "@/editor/gutter.tsx";
import { Header } from "@/editor/header.tsx";
import {
  buildCommentText,
  findSourceLine,
  formatLineRange,
  guardedLineNumbers,
  lineCount,
  lineEndOffset,
  lineStartOffset,
  linesForPreviewText,
  linesForSelection,
  MAX_QUOTE_LENGTH,
  quoteForLines,
  squashQuote,
} from "@/editor/lines.ts";
import {
  FAB_ICON_PATHS,
  FAB_LABEL,
  NO_ANSWER,
  COMMENT_HINT,
  NO_AUTOFILL,
  READ_ONLY_COMMENT_HINT,
  READ_ONLY_STATUS,
  SIDE_OFF_CLASS,
} from "@/editor/markup.ts";
import { Preview } from "@/editor/preview.tsx";
import { openingText, restoredThreads } from "@/editor/state.ts";
import type {
  EditorApi,
  EditorDependencies,
  EditorState,
  LineRange,
  ScrollPair,
  Snapshot,
} from "@/editor/types.ts";
import { useEditorFile } from "@/editor/use-editor-file.ts";
import { useScrollSync } from "@/editor/use-scroll-sync.ts";

const CLICK_TEXT_LENGTH = 80;
const NO_LOCKED_LINES = new Set<number>();
const CLOSE_PANE_KEY = "Escape";
const FILE_CHANGED_ON_DISK = "The file changed on disk. Saving will be refused until you reload.";

function selectedPreviewText(previewPane: HTMLElement): string {
  const selection = window.getSelection();
  const text = !selection || selection.isCollapsed ? "" : selection.toString().trim();
  const inside = (node: Node | null) => node != null && previewPane.contains(node);
  return selection && text && inside(selection.anchorNode) && inside(selection.focusNode)
    ? text
    : "";
}

function storedThreads(threads: ThreadEntry[]): EditorState["threads"] {
  return threads.map(({ firstLine, lastLine, quote, note, answer }) => ({
    firstLine,
    lastLine,
    quote,
    note,
    answer,
  }));
}

export function Editor({
  deps,
  container,
  onClose,
  ref,
}: {
  deps: EditorDependencies;
  container: HTMLElement;
  onClose: () => void;
  ref: Ref<EditorApi>;
}) {
  const saved = deps.initial ?? null;
  const readOnly = deps.readOnly === true;
  const textRef = useRef<HTMLTextAreaElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const [initialText] = useState(() => openingText(deps));
  const [text, setText] = useState(initialText);
  const [selectedLines, setSelectedLines] = useState<LineRange>(saved?.lines ?? [1, 1]);
  const anchorLine = useRef(selectedLines[0]);
  const [threads, setThreads] = useState<ThreadEntry[]>(() =>
    restoredThreads(saved).map((thread, id) => ({ ...thread, id })),
  );
  const nextThreadId = useRef(threads.length);
  const [draft, setDraft] = useState(saved?.draft ?? "");
  const [sideOpen, setSideOpen] = useState(saved ? !saved.hidden : false);
  const [bannerMessage, setBannerMessage] = useState<BannerMessage | null>(null);
  const [bannerVisible, setBannerVisible] = useState(false);
  const [statusNote, setStatusNote] = useState("");
  const [previewPick, setPreviewPick] = useState<string | null>(null);
  const [, setActionVersion] = useState(0);
  const pendingScroll = useRef<ScrollPair>([saved?.editorScroll ?? 0, saved?.previewScroll ?? 0]);
  const scroll = useScrollSync(
    { text: textRef, preview: previewRef, gutter: gutterRef },
    deps.persist,
  );

  const area = (): HTMLTextAreaElement => {
    if (!textRef.current) {
      throw new Error(`the editor for ${deps.fileName} is not mounted`);
    }
    return textRef.current;
  };
  const focusText = () => textRef.current?.focus({ preventScroll: true });

  const showBanner = (message: string, actions: BannerAction[] = []) => {
    setBannerMessage({ text: message, actions });
    setBannerVisible(true);
  };
  const hideBanner = () => setBannerVisible(false);

  const replaceContents = (snapshot: Snapshot) => {
    area().value = snapshot.text;
    setText(snapshot.text);
    file.commit({ savedText: snapshot.text, base: snapshot.base });
    hideBanner();
    setStatusNote("");
    setPreviewPick(null);
  };

  const file = useEditorFile(deps, (snapshot) => {
    if (area().value !== file.latest.current.savedText) {
      showBanner(FILE_CHANGED_ON_DISK, [
        {
          label: "Reload and discard mine",
          run: () => {
            replaceContents(snapshot);
            focusText();
          },
        },
      ]);
      return;
    }
    replaceContents(snapshot);
    setStatusNote("Updated by the agent");
  });

  const isDirtyNow = () => (textRef.current?.value ?? text) !== file.latest.current.savedText;
  const dirty = text !== file.savedText;

  const saveText = async () => {
    const outcome = await file.save(area().value);
    if (outcome.saved) {
      hideBanner();
      setStatusNote("Saved");
    } else if (outcome.message) {
      showBanner(outcome.message);
    }
  };

  const syncSelectionFromCaret = () => {
    const { value, selectionStart, selectionEnd } = area();
    const lines = linesForSelection(value, selectionStart, selectionEnd);
    setSelectedLines(lines);
    [anchorLine.current] = lines;
    setPreviewPick(null);
    if (selectionStart !== selectionEnd) {
      setSideOpen(true);
    }
  };

  const selectLineRange = (firstLine: number, lastLine: number) => {
    const textArea = area();
    const startLine = Math.min(firstLine, lastLine);
    const endLine = Math.max(firstLine, lastLine);
    setSelectedLines([startLine, endLine]);
    setPreviewPick(null);
    textArea.setSelectionRange(
      lineStartOffset(textArea.value, startLine),
      lineEndOffset(textArea.value, endLine),
    );
    textArea.focus({ preventScroll: true });
    setSideOpen(true);
  };

  const onLine = (lineNumber: number, extend: boolean) => {
    selectLineRange(extend ? anchorLine.current : lineNumber, lineNumber);
    if (!extend) {
      anchorLine.current = lineNumber;
    }
  };

  const onPreviewClick = (event: MouseEvent<HTMLDivElement>) => {
    if (window.getSelection()?.isCollapsed) {
      setSideOpen(false);
    }
    const textArea = area();
    const target = event.target instanceof HTMLElement ? event.target : null;
    const clickedText = target?.textContent.trim().slice(0, CLICK_TEXT_LENGTH) ?? "";
    const lineNumber = clickedText ? findSourceLine(textArea.value, clickedText) : 0;
    if (lineNumber) {
      const offset = lineStartOffset(textArea.value, lineNumber);
      textArea.setSelectionRange(offset, offset);
      syncSelectionFromCaret();
    }
    textArea.focus({ preventScroll: true });
  };

  const onPreviewMouseUp = () => {
    const captured = previewRef.current ? selectedPreviewText(previewRef.current) : "";
    if (!captured) {
      return;
    }
    setTimeout(() => {
      const range = linesForPreviewText(area().value, captured);
      if (range) {
        setSelectedLines(range);
        [anchorLine.current] = range;
        setPreviewPick(null);
      } else {
        setPreviewPick(captured.slice(0, MAX_QUOTE_LENGTH));
      }
      setSideOpen(true);
    }, 0);
  };

  const sendComment = async () => {
    const note = draft.trim();
    if (!note) {
      return;
    }
    if (isDirtyNow()) {
      await saveText();
    }
    if (isDirtyNow()) {
      return;
    }
    const [firstLine, lastLine] = selectedLines;
    const quote = squashQuote(quoteForLines(area().value, firstLine, lastLine));
    const id = nextThreadId.current++;
    setThreads((current) => [{ id, firstLine, lastLine, quote, note, answer: "" }, ...current]);
    setDraft("");
    setPreviewPick(null);
    const commentText = buildCommentText(
      deps.jobId,
      deps.fileName,
      [firstLine, lastLine],
      quote,
      note,
    );
    let answer: string;
    try {
      answer = await deps.comment(commentText);
    } catch {
      answer = NO_ANSWER;
    }
    setThreads((current) =>
      current.map((thread) => (thread.id === id ? { ...thread, answer } : thread)),
    );
  };

  const requestClose = () => {
    if (!isDirtyNow()) {
      onClose();
      return;
    }
    showBanner("You have unsaved changes.", [
      { label: "Discard and close", run: onClose },
      {
        label: "Keep editing",
        run: () => {
          hideBanner();
          focusText();
        },
      },
    ]);
  };

  useImperativeHandle(ref, () => ({
    dirty: isDirtyNow,
    state: () => {
      const [editorScroll, previewScroll] = container.hidden
        ? pendingScroll.current
        : scroll.current();
      return {
        draft,
        hidden: !sideOpen,
        lines: selectedLines,
        threads: storedThreads(threads),
        unsaved: isDirtyNow() ? area().value : null,
        base: file.latest.current.base,
        editorScroll,
        previewScroll,
      };
    },
    requestClose,
    refresh: () => setActionVersion((version) => version + 1),
    hide: () => {
      if (!container.hidden) {
        pendingScroll.current = scroll.current();
      }
      container.hidden = true;
    },
    show: () => {
      if (container.hidden) {
        container.hidden = false;
        scroll.restore(pendingScroll.current);
      }
      focusText();
    },
  }));

  useLayoutEffect(() => {
    if (textRef.current) {
      textRef.current.value = initialText;
    }
  }, [initialText]);

  useLayoutEffect(() => {
    container.className = sideOpen ? "ed" : `ed ${SIDE_OFF_CLASS}`;
  }, [container, sideOpen]);

  const wasDirty = useRef(false);
  useEffect(() => {
    if (dirty !== wasDirty.current) {
      wasDirty.current = dirty;
      deps.changed();
    }
  }, [deps, dirty]);

  useEffect(() => {
    deps.persist();
  }, [deps, draft, sideOpen, selectedLines, threads, text, file.base]);

  const onRootKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "s") {
      event.preventDefault();
      if (!readOnly) {
        void saveText();
      }
    }
    if (event.key === CLOSE_PANE_KEY && sideOpen) {
      event.preventDefault();
      setSideOpen(false);
      focusText();
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onRootKeyDown(event);
    container.addEventListener("keydown", listener);
    return () => container.removeEventListener("keydown", listener);
  }, [container]);

  const onNativeSelect = useEffectEvent(syncSelectionFromCaret);
  useEffect(() => {
    const textArea = textRef.current;
    const listener = () => onNativeSelect();
    textArea?.addEventListener("select", listener);
    return () => textArea?.removeEventListener("select", listener);
  }, []);

  const [firstLine, lastLine] = selectedLines;
  const action = deps.action?.() ?? null;
  const savedStatus = dirty ? "Unsaved changes" : "Saved";
  return (
    <>
      <Header
        fileName={deps.fileName}
        status={statusNote || (readOnly ? READ_ONLY_STATUS : savedStatus)}
        dirty={dirty}
        action={action}
        onBack={deps.back}
        onSave={
          readOnly
            ? null
            : () => {
                focusText();
                void saveText();
              }
        }
        onClose={requestClose}
      />
      <Banner message={bannerMessage} visible={bannerVisible} />
      <div className={readOnly ? "edmain split code" : "edmain"}>
        {!readOnly && (
          <Preview
            text={text}
            paneRef={previewRef}
            onScroll={scroll.onPreviewScroll}
            onClick={onPreviewClick}
            onMouseUp={onPreviewMouseUp}
          />
        )}
        <div className="edwrap">
          <Gutter
            ref={gutterRef}
            lineTotal={lineCount(text)}
            lockedLines={readOnly ? NO_LOCKED_LINES : guardedLineNumbers(file.savedText)}
            selected={selectedLines}
            commented={(lineNumber) =>
              threads.some(
                (thread) => lineNumber >= thread.firstLine && lineNumber <= thread.lastLine,
              )
            }
            onLine={onLine}
          />
          <textarea
            ref={textRef}
            readOnly={readOnly}
            wrap="off"
            spellCheck={false}
            aria-label={`Text of ${deps.fileName}`}
            {...NO_AUTOFILL}
            onInput={() => {
              setText(area().value);
              setStatusNote("");
              syncSelectionFromCaret();
            }}
            onClick={syncSelectionFromCaret}
            onKeyUp={(event) => {
              if (event.key !== CLOSE_PANE_KEY) {
                syncSelectionFromCaret();
              }
            }}
            onScroll={scroll.onTextScroll}
          />
        </div>
        <CommentPane
          fileName={deps.fileName}
          hint={readOnly ? READ_ONLY_COMMENT_HINT : COMMENT_HINT}
          rangeLabel={
            previewPick === null
              ? `${deps.fileName}:${formatLineRange(firstLine, lastLine)}`
              : deps.fileName
          }
          quote={previewPick ?? quoteForLines(text, firstLine, lastLine)}
          draft={draft}
          threads={threads}
          onDraft={setDraft}
          onSend={() => void sendComment()}
          onDismiss={() => {
            setSideOpen(false);
            focusText();
          }}
          onJump={selectLineRange}
        />
      </div>
      <button
        type="button"
        className="ed-fab"
        aria-label={FAB_LABEL}
        title={FAB_LABEL}
        aria-expanded={sideOpen}
        onClick={() => setSideOpen((open) => !open)}
      >
        <Icon paths={FAB_ICON_PATHS} />
      </button>
    </>
  );
}
