import { useLayoutEffect, useRef, type ReactNode } from "react";
import { RunsIcon } from "@/board/runs/icons.tsx";

const NEAR_BOTTOM_PX = 80;

export function Pill({ label, className = "" }: { label: string; className?: string }) {
  return <span className={`ss-pill ${className}`.trim()}>{label}</span>;
}

export function PaneHeader({
  title,
  pills,
  aside,
  below,
  onClose,
}: {
  title: string;
  pills?: ReactNode;
  aside?: ReactNode;
  below?: ReactNode;
  onClose: () => void;
}) {
  return (
    <header className="ss-head">
      <div className="ss-head-row">
        <h2>{title}</h2>
        {pills}
        <span className="ss-grow" />
        <div className="ss-head-aside">
          {aside}
          <button type="button" className="ss-close" aria-label="Close sessions" onClick={onClose}>
            <RunsIcon name="close" />
          </button>
        </div>
      </div>
      {below}
    </header>
  );
}

/** Follows new output while the reader is at the bottom, and leaves the scroll alone once they scroll up. */
export function Feed({ children }: { children: ReactNode }) {
  const feed = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => {
    if (feed.current && stick.current) {
      feed.current.scrollTop = feed.current.scrollHeight;
    }
  });
  const onScroll = () => {
    const node = feed.current;
    if (node) {
      stick.current = node.scrollHeight - node.scrollTop - node.clientHeight < NEAR_BOTTOM_PX;
    }
  };
  return (
    <div className="ss-feed" ref={feed} onScroll={onScroll}>
      <div className="ss-column">{children}</div>
    </div>
  );
}

export function Empty({ text, center = false }: { text: string; center?: boolean }) {
  return <p className={center ? "ss-empty center" : "ss-empty"}>{text}</p>;
}
