import { useEffect } from "react";
import { useAskState, type AskState } from "@/ask/store.ts";
import { loadCompact } from "@/ask/transport.ts";

/** The chat's state; loads the board's compaction setting once on mount. */
export function useAsk(): AskState {
  useEffect(() => {
    void loadCompact();
  }, []);
  return useAskState();
}
