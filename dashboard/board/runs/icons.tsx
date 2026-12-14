import { Icon } from "@/components/icon.tsx";

const RING = "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18";
const ICONS = {
  menu: ["M4 6h16", "M4 12h10", "M4 18h7", "M17 15l3 3-3 3"],
  ok: [RING, "M8.5 12.5l2.5 2.5 4.5-5"],
  failed: [RING, "M9.5 9.5l5 5", "M14.5 9.5l-5 5"],
  stopped: [RING, "M9 12h6"],
  live: ["M12 3a9 9 0 1 1-9 9"],
  agent: ["M12 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8", "M5 20a7 7 0 0 1 14 0"],
  workers: ["M4 12h3l2-5 4 10 2-5h5"],
  chat: ["M5 5h14v10H9l-4 4z"],
  terminal: ["M5 7l4 4-4 4", "M11 16h8"],
  audit: ["M8 6h12", "M8 12h12", "M8 18h12", "M4 6h.01", "M4 12h.01", "M4 18h.01"],
  clock: [RING, "M12 7v5l3 2"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  chevron: ["M9 6l6 6-6 6"],
} as const;

export type IconName = keyof typeof ICONS;

export function RunsIcon({ name, className = "" }: { name: IconName; className?: string }) {
  return <Icon paths={ICONS[name]} className={`ss-icon ${className}`.trim()} />;
}

export function StateIcon({ state }: { state: string }) {
  if (state === "live") {
    return <RunsIcon name="live" className="ss-state live" />;
  }
  if (state === "ok" || state === "done") {
    return <RunsIcon name="ok" className="ss-state ok" />;
  }
  return state === "stopped" ? (
    <RunsIcon name="stopped" className="ss-state stopped" />
  ) : (
    <RunsIcon name="failed" className="ss-state failed" />
  );
}
