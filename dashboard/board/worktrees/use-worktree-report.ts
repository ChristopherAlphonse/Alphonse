import { useCallback, useEffect, useState } from "react";
import { parseReport, type WorktreeReport } from "@/board/worktrees/report.ts";
import { isRecord, request } from "@/store/payloads.ts";

const REFRESH_MS = 30_000;

async function fetchReport(): Promise<WorktreeReport | null> {
  try {
    const response = await request("/api/worktrees");
    if (!response.ok) {
      throw new Error(`status ${response.status}`);
    }
    return parseReport((await response.json()) as unknown);
  } catch {
    return null;
  }
}

/** The answer to a remove, as the notice line shows it. */
export async function removeWorktree(path: string): Promise<string> {
  try {
    const response = await request("/api/worktrees/remove", {
      method: "POST",
      body: JSON.stringify({ path }),
    });
    const json: unknown = response.ok ? await response.json() : {};
    const body = isRecord(json) ? json : {};
    const output = body["output"];
    if (typeof output !== "string") {
      return "The board did not answer.";
    }
    return body["ok"] === true ? "Removed." : `Refused: ${output}`;
  } catch {
    return "The board did not answer.";
  }
}

/** Loads the report now, every 30 s, and each time the popover opens. */
export function useWorktreeReport(open: boolean) {
  const [report, setReport] = useState<WorktreeReport | null>(null);
  const refresh = useCallback(async () => setReport(await fetchReport()), []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (open) {
      void refresh();
    }
  }, [open, refresh]);

  return { report, refresh };
}
