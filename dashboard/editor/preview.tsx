import { useLayoutEffect, useRef, type MouseEvent, type RefObject } from "react";
import { renderMarkdown } from "@/lib/markdown.ts";
import { watchTableFit } from "@/lib/table-fit.ts";
import { enhanceMermaid } from "@/mermaid.ts";

const PREVIEW_DEBOUNCE_MS = 150;

function paint(pane: HTMLElement, text: string): void {
  const page = renderMarkdown(text);
  void enhanceMermaid(page);
  pane.replaceChildren(page);
  watchTableFit(pane);
}

export function Preview({
  text,
  paneRef,
  onScroll,
  onClick,
  onMouseUp,
}: {
  text: string;
  paneRef: RefObject<HTMLDivElement | null>;
  onScroll: () => void;
  onClick: (event: MouseEvent<HTMLDivElement>) => void;
  onMouseUp: () => void;
}) {
  const paintedText = useRef<string | null>(null);
  useLayoutEffect(() => {
    const repaint = () => {
      if (paneRef.current && paintedText.current !== text) {
        paintedText.current = text;
        paint(paneRef.current, text);
      }
    };
    if (paintedText.current === null) {
      repaint();
    }
    const timer = window.setTimeout(repaint, PREVIEW_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [paneRef, text]);
  return (
    <div
      className="edprev"
      aria-hidden="true"
      ref={paneRef}
      onScroll={onScroll}
      onClick={onClick}
      onMouseUp={onMouseUp}
    />
  );
}
