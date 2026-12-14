import { useEffect } from "react";
import { useAskState, type AskState } from "@/ask/store.ts";
import { loadCompact } from "@/ask/transport.ts";

export function useAsk(): AskState {
  useEffect(() => {
    void loadCompact();
  }, []);
  return useAskState();
}
