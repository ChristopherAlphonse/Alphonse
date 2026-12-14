import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { RunsIcon } from "@/board/runs/icons.tsx";
import { AuditPane, TickPane } from "@/board/runs/log-panes.tsx";
import { RunPane } from "@/board/runs/run-pane.tsx";
import { RunsSidebar } from "@/board/runs/sidebar.tsx";
import { useEarlierSessions } from "@/board/runs/use-earlier-sessions.ts";
import { runsInJob, useRunsData, type View } from "@/board/runs/use-runs-data.ts";
import { popovers, showPopover, usePopover } from "@/lib/popovers.ts";

export function RunsPopover({ button, popover }: { button: HTMLElement; popover: HTMLElement }) {
  const open = usePopover("runs");
  const [view, setView] = useState<View>("run");
  const [job, setJob] = useState("");
  const [selected, setSelected] = useState("");
  const [agentFilter, setAgentFilter] = useState("");
  const { runs, detail, tickLines, audit } = useRunsData({ open, view, job, selected });
  const { earlierRuns, clearing, clear } = useEarlierSessions(open);

  const scoped = runsInJob(runs, job);
  const current = selected || scoped[0]?.id || "";
  const live = runs.filter((run) => run.live).length;

  useEffect(() => {
    if (!selected && current) {
      setSelected(current);
    }
  }, [selected, current]);

  useEffect(() => {
    button.onclick = popovers.toggleRuns;
    return () => {
      button.onclick = null;
    };
  }, [button]);

  useEffect(() => {
    showPopover(popover, button, open);
    button.classList.toggle("on", open);
    button.setAttribute("aria-expanded", String(open));
  }, [open, button, popover]);

  useEffect(() => {
    button.classList.toggle("runs-live", live > 0);
    button.title = live ? `${live} agent running now` : "Sessions: every agent run";
  }, [live, button]);

  const close = popovers.closeRuns;
  const pick = (next: View, id = "") => {
    setView(next);
    if (id && id !== current) {
      setSelected(id);
      setAgentFilter("");
    }
  };
  const pickJob = (next: string) => {
    setJob(next);
    setSelected("");
    setAgentFilter("");
  };

  const panes: Record<View, () => ReactNode> = {
    run: () => (
      <RunPane
        run={detail}
        job={job}
        agentFilter={agentFilter}
        onClearAgent={() => setAgentFilter("")}
        onClose={close}
      />
    ),
    tick: () => <TickPane lines={tickLines} onClose={close} />,
    audit: () => <AuditPane lines={audit} job={job} onClose={close} />,
  };

  return (
    <>
      {createPortal(
        <>
          <RunsIcon name="menu" />
          <span className="wt-label">Sessions</span>
        </>,
        button,
      )}
      <header className="ss-drawer-head">
        <button type="button" className="ss-back" onClick={close}>
          <span aria-hidden="true">←</span> Back to the board
        </button>
        {earlierRuns > 0 && (
          <button
            type="button"
            className="ss-clear"
            disabled={clearing}
            onClick={() => void clear()}
          >
            {clearing
              ? "Deleting…"
              : `Delete ${earlierRuns} ${earlierRuns === 1 ? "run" : "runs"} from earlier sessions`}
          </button>
        )}
      </header>
      <RunsSidebar
        runs={runs}
        scoped={scoped}
        job={job}
        view={view}
        selected={current}
        detail={detail}
        agentFilter={agentFilter}
        onJob={pickJob}
        onPick={pick}
        onAgent={(id) => setAgentFilter((was) => (was === id ? "" : id))}
      />
      <section className="ss-main">{panes[view]()}</section>
    </>
  );
}
