import { useCallback, useEffect, useState } from "react";
import { isRecord, request } from "@/store/payloads.ts";

async function loadEarlierRuns(): Promise<number> {
  try {
    const response = await request("/api/sessions");
    const body: unknown = response.ok ? await response.json() : null;
    return isRecord(body) && typeof body["earlierRuns"] === "number" ? body["earlierRuns"] : 0;
  } catch {
    return 0;
  }
}

export function useEarlierSessions(open: boolean) {
  const [earlierRuns, setEarlierRuns] = useState(0);
  const [clearing, setClearing] = useState(false);

  const refresh = useCallback(async () => setEarlierRuns(await loadEarlierRuns()), []);

  useEffect(() => {
    if (open) {
      void refresh();
    }
  }, [open, refresh]);

  const clear = async () => {
    setClearing(true);
    try {
      await request("/api/sessions/clear", { method: "POST", body: "{}" });
    } finally {
      setClearing(false);
      await refresh();
    }
  };

  return { earlierRuns, clearing, clear };
}
