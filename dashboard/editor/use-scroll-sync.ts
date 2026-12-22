import { useEffect, useRef, type RefObject } from "react";
import type { ScrollPair } from "@/editor/types.ts";

const SCROLL_LEADER_MS = 100;
const RESTORING = "restoring";

type Panes = {
  text: RefObject<HTMLTextAreaElement | null>;
  preview: RefObject<HTMLDivElement | null>;
  gutter: RefObject<HTMLDivElement | null>;
};

export function useScrollSync({ text, preview, gutter }: Panes, onScrolled: () => void) {
  const leader = useRef<HTMLElement | typeof RESTORING | null>(null);
  const leaderTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(leaderTimer.current), []);

  const lead = (source: HTMLElement | typeof RESTORING) => {
    leader.current = source;
    window.clearTimeout(leaderTimer.current);
    leaderTimer.current = window.setTimeout(() => (leader.current = null), SCROLL_LEADER_MS);
  };

  const follow = (source: HTMLElement | null, target: HTMLElement | null) => {
    if (!source || !target || (leader.current !== null && leader.current !== source)) {
      return;
    }
    lead(source);
    const sourceRange = source.scrollHeight - source.clientHeight;
    const targetRange = target.scrollHeight - target.clientHeight;
    target.scrollTop = sourceRange > 0 ? (source.scrollTop / sourceRange) * targetRange : 0;
  };

  return {
    onTextScroll: () => {
      if (gutter.current && text.current) {
        gutter.current.scrollTop = text.current.scrollTop;
      }
      follow(text.current, preview.current);
      onScrolled();
    },
    onPreviewScroll: () => {
      follow(preview.current, text.current);
      onScrolled();
    },
    current: (): ScrollPair => [text.current?.scrollTop ?? 0, preview.current?.scrollTop ?? 0],
    restore: ([textScroll, previewScroll]: ScrollPair) => {
      lead(RESTORING);
      if (text.current) {
        text.current.scrollTop = textScroll;
      }
      if (preview.current) {
        preview.current.scrollTop = previewScroll;
      }
    },
  };
}
