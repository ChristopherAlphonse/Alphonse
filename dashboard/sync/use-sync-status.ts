import { useCallback, useEffect, useState } from "react";
import { parseStatus, type SyncStatus } from "@/sync/status.ts";
import { request } from "@/store/payloads.ts";

const REFRESH_MS = 30_000;

async function fetchStatus(): Promise<SyncStatus | null> {
  try {
    const response = await request("/api/sync");
    if (!response.ok) {
      throw new Error(`status ${response.status}`);
    }
    return parseStatus((await response.json()) as unknown);
  } catch {
    return null;
  }
}

/** Loads the sync status now and every 30 s; refresh() also returns what it loaded. */
export function useSyncStatus() {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const refresh = useCallback(async () => {
    const next = await fetchStatus();
    setStatus(next);
    return next;
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  return { status, refresh };
}
