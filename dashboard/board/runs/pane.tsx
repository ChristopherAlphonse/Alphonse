import { useLayoutEffect, useRef, type ReactNode } from "react";

const NEAR_BOTTOM_PX = 80;

export function PaneFacts({ children }: { children: ReactNode }) {
  return <header className="ss-facts">{children}</header>;
}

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
