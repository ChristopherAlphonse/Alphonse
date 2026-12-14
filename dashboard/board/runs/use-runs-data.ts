import { useEffect, useRef, useState } from "react";
import { parseAudit, parseRun, text, type AuditLine, type Run } from "@/board/sessions-data.ts";
import { request } from "@/store/payloads.ts";

export type View = "run" | "tick" | "audit";

const REFRESH_MS = 3000;
const IDLE_REFRESH_MS = 15_000;

export const runsInJob = (runs: Run[], job: string): Run[] =>
  runs.filter((run) => !job || run.job === job);

async function fetchJson(path: string): Promise<unknown> {
  try {
    const response = await request(path);
    return response.ok ? ((await response.json()) as unknown) : null;
  } catch {
    return null;
  }
}

/**
 * Polls the run list, quickly while the popover is open and slowly while it is closed so the
 * button's live dot stays current. While open it also loads what the current view shows.
 */
export function useRunsData({
  open,
  view,
  job,
  selected,
}: {
  open: boolean;
  view: View;
  job: string;
  selected: string;
}) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [detail, setDetail] = useState<Run | null>(null);
  const [tickLines, setTickLines] = useState<string[]>([]);
  const [audit, setAudit] = useState<AuditLine[]>([]);
  // The poll reads the newest detail without restarting each time it changes.
  const detailRef = useRef<Run | null>(null);

  useEffect(() => {
    const stale = new AbortController();
    // A function call, not a property read: TypeScript would keep a read narrowed across the awaits.
    const isStale = () => stale.signal.aborted;
    const refresh = async () => {
      const body = await fetchJson("/api/runs");
      const list = Array.isArray(body)
        ? body.map(parseRun).filter((run): run is Run => run !== null)
        : [];
      if (isStale()) {
        return;
      }
      setRuns(list);
      if (!open) {
        return;
      }
      if (view === "run") {
        const id = selected || runsInJob(list, job)[0]?.id || "";
        const listed = list.find((run) => run.id === id);
        const current = detailRef.current;
        if (id && (!current || current.id !== id || current.live || listed?.live)) {
          const next = parseRun(await fetchJson(`/api/run?id=${encodeURIComponent(id)}`));
          if (!isStale()) {
            detailRef.current = next;
            setDetail(next);
          }
        }
      } else if (view === "tick") {
        const lines = await fetchJson("/api/tick-log");
        if (!isStale()) {
          setTickLines(Array.isArray(lines) ? lines.map(text) : []);
        }
      } else {
        const lines = parseAudit(await fetchJson(`/api/audit?job=${encodeURIComponent(job)}`));
        if (!isStale()) {
          setAudit(lines);
        }
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), open ? REFRESH_MS : IDLE_REFRESH_MS);
    return () => {
      stale.abort();
      window.clearInterval(timer);
    };
  }, [open, view, job, selected]);

  return { runs, detail, tickLines, audit };
}
