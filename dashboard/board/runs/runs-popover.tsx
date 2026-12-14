import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { RunsIcon } from "@/board/runs/icons.tsx";
import { AuditPane, TickPane } from "@/board/runs/log-panes.tsx";
import { RunPane } from "@/board/runs/run-pane.tsx";
import { RunsSidebar } from "@/board/runs/sidebar.tsx";
import { runsInJob, useRunsData, type View } from "@/board/runs/use-runs-data.ts";
import { requireElement } from "@/lib/dom.ts";

export function RunsPopover({ button, popover }: { button: HTMLElement; popover: HTMLElement }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("run");
  const [job, setJob] = useState("");
  const [selected, setSelected] = useState("");
  const [agentFilter, setAgentFilter] = useState("");
  const { runs, detail, tickLines, audit } = useRunsData({ open, view, job, selected });

  const scoped = runsInJob(runs, job);
  const current = selected || scoped[0]?.id || "";
  const live = runs.filter((run) => run.live).length;

  // Pin the first run once it appears, so a newer run does not steal the selection.
  useEffect(() => {
    if (!selected && current) {
      setSelected(current);
    }
  }, [selected, current]);

  // The button and the popover element live in index.html, outside this root.
  useEffect(() => {
    button.onclick = () => setOpen((wasOpen) => !wasOpen);
    return () => {
      button.onclick = null;
    };
  }, [button]);

  useEffect(() => {
    popover.hidden = !open;
    button.classList.toggle("on", open);
    if (open) {
      requireElement("wt-pop").hidden = true;
      requireElement("sync-pop").hidden = true;
    }
  }, [open, button, popover]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    button.classList.toggle("runs-live", live > 0);
    button.title = live ? `${live} agent running now` : "Sessions: every agent run";
  }, [live, button]);

  const close = () => setOpen(false);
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
