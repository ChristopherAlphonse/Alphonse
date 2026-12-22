import { formatLineRange } from "@/editor/lines.ts";
import { COMMENT_PLACEHOLDER, NO_AUTOFILL } from "@/editor/markup.ts";
import type { CommentThread } from "@/editor/types.ts";

const COMMENT_ROWS = 4;

export type ThreadEntry = CommentThread & { id: number };

function ThreadCard({
  thread,
  fileName,
  onJump,
}: {
  thread: ThreadEntry;
  fileName: string;
  onJump: (firstLine: number, lastLine: number) => void;
}) {
  return (
    <div className="edthread">
      <button
        type="button"
        className="edjump"
        onClick={() => onJump(thread.firstLine, thread.lastLine)}
      >
        {`${fileName}:${formatLineRange(thread.firstLine, thread.lastLine)}`}
      </button>
      <div className="edq">{thread.quote}</div>
      <div className="edn">{thread.note}</div>
      <div className="eda">{thread.answer || "Asking the agent..."}</div>
    </div>
  );
}

export function CommentPane({
  fileName,
  rangeLabel,
  hint,
  quote,
  draft,
  threads,
  onDraft,
  onSend,
  onDismiss,
  onJump,
}: {
  fileName: string;
  rangeLabel: string;
  hint: string;
  quote: string;
  draft: string;
  threads: ThreadEntry[];
  onDraft: (draft: string) => void;
  onSend: () => void;
  onDismiss: () => void;
  onJump: (firstLine: number, lastLine: number) => void;
}) {
  return (
    <aside className="edside">
      <button type="button" className="ed-dismiss" aria-label="Close" onClick={onDismiss}>
        ×
      </button>
      <div className="edcompose">
        <div className="edhrow">
          <div className="edh">Comment on selection</div>
        </div>
        <div className="edref">{rangeLabel}</div>
        <pre className="edpick">{quote}</pre>
        <textarea
          placeholder={COMMENT_PLACEHOLDER}
          rows={COMMENT_ROWS}
          spellCheck={false}
          {...NO_AUTOFILL}
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              onSend();
            }
          }}
        />
        <div className="edsend">
          <span className="edhint">{hint}</span>
          <button type="button" className="go" onClick={onSend}>
            Send to agent
          </button>
        </div>
      </div>
      <div className="edthreads">
        {threads.map((thread) => (
          <ThreadCard key={thread.id} thread={thread} fileName={fileName} onJump={onJump} />
        ))}
      </div>
    </aside>
  );
}
