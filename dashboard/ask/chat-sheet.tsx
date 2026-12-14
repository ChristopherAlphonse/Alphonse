import { useLayoutEffect, useMemo, useRef } from "react";
import type { ChatBubble } from "@/ask/options.ts";
import { createElement } from "@/lib/dom.ts";
import { renderMarkdown } from "@/lib/markdown.ts";

function bubbleHtml({ kind, text, name }: ChatBubble): string {
  const line = createElement("div");
  if (name) {
    line.append(createElement("div", "botname", name));
  }
  line.append(kind === "bot" ? renderMarkdown(text) : text);
  return line.innerHTML;
}

function ChatLine({ line }: { line: ChatBubble }) {
  const html = useMemo(() => bubbleHtml(line), [line]);
  // Built by createElement and the markdown renderer, which set text, never parse it as HTML.
  return <div className={line.kind} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function ChatSheet({
  open,
  question,
  bubbles,
  onClose,
}: {
  open: boolean;
  question: string;
  bubbles: ChatBubble[];
  onClose: () => void;
}) {
  const sheet = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (open && sheet.current) {
      sheet.current.scrollTop = sheet.current.scrollHeight;
    }
  }, [open, bubbles.length]);

  return (
    <div id="ask-sheet" ref={sheet} hidden={!open}>
      <div id="ask-head">
        <kbd id="ask-esc" title="Press Esc to close">
          esc
        </kbd>
        <span id="ask-q">{question}</span>
        <button id="ask-close" type="button" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div id="ask-log">
        {bubbles.map((line, index) => (
          // The log only grows at the end and never reorders.
          // oxlint-disable-next-line react/no-array-index-key
          <ChatLine key={index} line={line} />
        ))}
      </div>
    </div>
  );
}
