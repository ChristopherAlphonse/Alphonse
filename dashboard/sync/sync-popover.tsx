import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/icon.tsx";
import { requireElement } from "@/lib/dom.ts";
import { popovers, showPopover, usePopover } from "@/lib/popovers.ts";
import { request } from "@/store/payloads.ts";
import { LABELS, logText, modeOf, outOfDateReasons, parseEntry, type Mode } from "@/sync/status.ts";
import { useSyncStatus } from "@/sync/use-sync-status.ts";

const RESTART_REDIRECT_MS = 1500;
const UPDATED_NOTICE_MS = 3000;

type IconKey = "ok" | "warn" | "bad";
const ICONS: Record<IconKey, readonly string[]> = {
  ok: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M8 12l3 3 5-6"],
  warn: [
    "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8",
    "M21 3v5h-5",
    "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16",
    "M8 16H3v5",
  ],
  bad: [
    "M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
    "M12 9v4",
    "M12 17h.01",
  ],
};
const ICON_BY_MODE: Partial<Record<Mode, IconKey>> = {
  outdated: "warn",
  running: "warn",
  failed: "bad",
};

async function postSync(): Promise<string> {
  try {
    const response = await request("/api/sync/run", { method: "POST", body: "{}" });
    const entry = response.ok ? parseEntry((await response.json()) as unknown) : null;
    return entry?.restartUrl ?? "";
  } catch {
    return "";
  }
}

export function SyncPopover({
  button,
  popover,
}: {
  button: HTMLButtonElement;
  popover: HTMLElement;
}) {
  const open = usePopover("sync");
  const { status, refresh } = useSyncStatus();
  const [running, setRunning] = useState(false);
  const [justUpdated, setJustUpdated] = useState(false);
  const runningRef = useRef(false);

  const runSync = async () => {
    if (runningRef.current) {
      return;
    }
    runningRef.current = true;
    setRunning(true);
    const restartUrl = await postSync();
    if (restartUrl) {
      requireElement("meta").textContent = "board updated, moving to the new one";
      window.setTimeout(() => {
        window.location.href = restartUrl;
      }, RESTART_REDIRECT_MS);
      return;
    }
    runningRef.current = false;
    setRunning(false);
    const last = (await refresh())?.log.at(-1);
    if (last && !last.ok) {
      popovers.openSync();
      return;
    }
    setJustUpdated(true);
    window.setTimeout(() => setJustUpdated(false), UPDATED_NOTICE_MS);
  };

  const mode = status ? modeOf(status, running, justUpdated) : null;

  useEffect(() => {
    showPopover(popover, button, open);
  }, [open, button, popover]);

  useEffect(() => {
    button.hidden = !status || !mode;
    if (!status || !mode) {
      return;
    }
    const spoken = mode === "current" ? `Up to date with skill ${status.version}` : LABELS[mode];
    button.className = `sync-${mode}`;
    button.title = spoken;
    button.setAttribute("aria-label", spoken);
    button.setAttribute("aria-live", "polite");
    button.disabled = mode === "running";
    const runsUpdate = mode === "outdated" || mode === "failed";
    button.onclick = runsUpdate ? () => void runSync() : popovers.toggleSync;
    if (runsUpdate) {
      button.removeAttribute("aria-haspopup");
      button.removeAttribute("aria-expanded");
    } else {
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-expanded", String(open));
    }
  });

  if (!status || !mode) {
    return null;
  }
  const reasons = outOfDateReasons(status);
  return (
    <>
      {createPortal(
        <>
          <Icon paths={ICONS[ICON_BY_MODE[mode] ?? "ok"]} />
          <span className="sync-label">{LABELS[mode]}</span>
        </>,
        button,
      )}
      <p className="sync-head">
        {reasons.length
          ? `Out of date: ${reasons.join("; ")}.`
          : `Up to date with skill ${status.version}.`}
      </p>
      <button type="button" className="sync-run" disabled={running} onClick={() => void runSync()}>
        {running ? "Updating…" : "Update now"}
      </button>
      <pre className="sync-log">{logText(status.log)}</pre>
    </>
  );
}
