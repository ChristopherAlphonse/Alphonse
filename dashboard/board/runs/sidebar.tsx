import type { ReactNode } from "react";
import { duration, status, type Run } from "@/board/sessions-data.ts";
import { Empty } from "@/board/runs/pane.tsx";
import { runTitle, STAGE_SOURCES } from "@/board/runs/titles.ts";
import type { View } from "@/board/runs/use-runs-data.ts";

function Row({
  on,
  state,
  title,
  aside,
  onClick,
}: Readonly<{
  on: boolean;
  state: string;
  title: string;
  aside: string;
  onClick: () => void;
}>) {
  return (
    <button
      type="button"
      className={on ? "ss-row on" : "ss-row"}
      aria-current={on ? "true" : undefined}
      onClick={onClick}
    >
      <span className={`ss-dot ${state}`} aria-label={state} />
      <span className="ss-row-title">{title}</span>
      <span className="ss-row-aside">{aside}</span>
    </button>
  );
}

function Group({
  label,
  rows,
}: Readonly<{ label: string; rows: ReactNode[] }>) {
  if (!rows.length) {
    return null;
  }
  return (
    <section className="ss-group">
      <h3>{label}</h3>
      {rows}
    </section>
  );
}

export function RunsSidebar({
  scoped,
  job,
  view,
  selected,
  detail,
  agentFilter,
  onPick,
  onAgent,
}: Readonly<{
  scoped: Run[];
  job: string;
  view: View;
  selected: string;
  detail: Run | null;
  agentFilter: string;
  onPick: (view: View, id?: string) => void;
  onAgent: (id: string) => void;
}>) {
  const runRow = (run: Run) => (
    <Row
      key={run.id}
      on={view === "run" && run.id === selected && !agentFilter}
      state={status(run).split(" ")[0] ?? ""}
      title={runTitle(run, job)}
      aside={duration(run)}
      onClick={() => onPick("run", run.id)}
    />
  );
  const workerRows =
    view === "run" && detail
      ? Object.entries(detail.agents).map(([id, agent]) => (
          <Row
            key={id}
            on={agentFilter === id}
            state={agent.status}
            title={agent.label}
            aside=""
            onClick={() => onAgent(id)}
          />
        ))
      : [];
  return (
    <nav className="ss-side" aria-label="Runs">
      {!scoped.length && (
        <Empty text="No agent runs in this session yet. They appear once tick or chat starts an agent." />
      )}
      <Group
        label="Stages"
        rows={scoped.filter((run) => STAGE_SOURCES.has(run.source)).map(runRow)}
      />
      <Group label="Workers" rows={workerRows} />
      <Group
        label="Chat"
        rows={scoped
          .filter((run) => !STAGE_SOURCES.has(run.source))
          .map(runRow)}
      />
      <Group
        label="Logs"
        rows={[
          <Row
            key="tick"
            on={view === "tick"}
            state="sys"
            title="Tick log"
            aside=""
            onClick={() => onPick("tick")}
          />,
          <Row
            key="audit"
            on={view === "audit"}
            state="sys"
            title="Audit log"
            aside=""
            onClick={() => onPick("audit")}
          />,
        ]}
      />
    </nav>
  );
}
