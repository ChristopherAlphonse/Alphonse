import { useEffect, useEffectEvent, useRef, useState } from "react";
import { guardedLines } from "@/editor/lines.ts";
import { everyVisible } from "@/lib/visible-interval.ts";
import type { EditorDependencies, Snapshot } from "@/editor/types.ts";

const FILE_POLL_INTERVAL_MS = 3000;
const GUARDED_LINES_CHANGED =
  "Lines like STATUS: and VERDICT: steer the board. Put them back to save.";

type FileVersion = { savedText: string; base: string };

export type SaveOutcome = { saved: true } | { saved: false; message: string | null };

export function useEditorFile(
  deps: EditorDependencies,
  onDiskChange: (snapshot: Snapshot) => void,
) {
  const [version, setVersion] = useState<FileVersion>({ savedText: deps.text, base: deps.base });
  const latest = useRef(version);
  const saving = useRef(false);

  const commit = (next: FileVersion) => {
    latest.current = next;
    setVersion(next);
  };

  const save = async (text: string): Promise<SaveOutcome> => {
    const { savedText, base } = latest.current;
    if (text === savedText || saving.current) {
      return { saved: false, message: null };
    }
    if (guardedLines(text).join("\n") !== guardedLines(savedText).join("\n")) {
      return { saved: false, message: GUARDED_LINES_CHANGED };
    }
    saving.current = true;
    try {
      const result = await deps.save(text, base);
      if (!result.ok) {
        return { saved: false, message: result.error };
      }
      commit({ savedText: text, base: result.base });
      return { saved: true };
    } finally {
      saving.current = false;
    }
  };

  const changedOnDisk = useEffectEvent(onDiskChange);
  useEffect(() => {
    let closed = false;
    const poll = async () => {
      const snapshot = await deps.load();
      if (!closed && snapshot && snapshot.base !== latest.current.base) {
        changedOnDisk(snapshot);
      }
    };
    const stop = everyVisible(() => void poll(), FILE_POLL_INTERVAL_MS);
    return () => {
      closed = true;
      stop();
    };
  }, [deps]);

  return { ...version, latest, commit, save };
}
