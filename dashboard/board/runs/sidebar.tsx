import type { ReactNode } from "react";
import { duration, short, status, sumTokens, type Run } from "@/board/sessions-data.ts";
import { RunsIcon, StateIcon, type IconName } from "@/board/runs/icons.tsx";
import { Empty } from "@/board/runs/pane.tsx";
import { CompactTokens } from "@/board/runs/stats.tsx";
import { runTitle, STAGE_SOURCES } from "@/board/runs/titles.ts";
import type { View } from "@/board/runs/use-runs-data.ts";

function NavRow({
  on,
  lead,
  title,
  meta,
  badge = "",
  onClick,
}: {
  on: boolean;
  lead: ReactNode;
  title: string;
  meta: string;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className={on ? "ss-row on" : "ss-row"} onClick={onClick}>
      {lead}
      <span className="ss-row-title">{title}</span>
      <small className="ss-row-meta">{meta}</small>
      {badge && <span className="ss-badge">{badge}</span>}
    </button>
  );
}

function Group({ label, icon, rows }: { label: string; icon: IconName; rows: ReactNode[] }) {
  if (!rows.length) {
    return null;
  }
  return (
    <>
      <div className="ss-group">
        <RunsIcon name={icon} />
        <span>{label}</span>
      </div>
      {rows}
    </>
  );
}

const joinMeta = (parts: string[]): string => parts.filter(Boolean).join(" · ");

export function RunsSidebar({
  runs,
  scoped,
  job,
  view,
  selected,
  detail,
  agentFilter,
  onJob,
  onPick,
  onAgent,
}: {
  runs: Run[];
  scoped: Run[];
  job: string;
  view: View;
  selected: string;
  detail: Run | null;
  agentFilter: string;
  onJob: (job: string) => void;
  onPick: (view: View, id?: string) => void;
  onAgent: (id: string) => void;
}) {
  const jobs = ["", ...new Set(runs.map((run) => run.job).filter(Boolean))];
  const runRow = (run: Run) => {
    const workers = Object.keys(run.agents).length;
    return (
      <NavRow
        key={run.id}
        on={view === "run" && run.id === selected}
        lead={<StateIcon state={status(run).split(" ")[0] ?? ""} />}
        title={runTitle(run, job)}
        meta={joinMeta([
          run.harness,
          duration(run),
          workers ? `${workers} workers` : "",
          run.tokens ? `${short(run.tokens.output)} out` : "",
        ])}
        badge={run.live ? "Live" : ""}
        onClick={() => onPick("run", run.id)}
      />
    );
  };
  const workerRows =
    view === "run" && detail
      ? Object.entries(detail.agents).map(([id, agent], index) => (
          <NavRow
            key={id}
            on={agentFilter === id}
            lead={
              <span className="ss-lead">
                <StateIcon state={agent.status} />
                <span className="ss-num">{`#${index + 1}`}</span>
              </span>
            }
            title={agent.label}
            meta={joinMeta([agent.status, agent.tokens ? `${short(agent.tokens.output)} out` : ""])}
            badge={agent.status === "live" ? "Live" : ""}
            onClick={() => onAgent(id)}
          />
        ))
      : [];
  return (
    <aside className="ss-side">
      <div className="ss-side-head">
        <div className="ss-side-title">
          <span>Sessions</span>
          <label className="ss-picker">
            <select
              className="ss-select"
              aria-label="Job"
              value={job}
              onChange={(event) => onJob(event.target.value)}
            >
              {jobs.map((value) => (
                <option key={value} value={value}>
                  {value || "All jobs"}
                </option>
              ))}
            </select>
            <RunsIcon name="chevron" className="ss-picker-icon" />
          </label>
        </div>
        <div className="ss-caption">Task total</div>
        <CompactTokens tokens={sumTokens(scoped.map((run) => run.tokens))} />
      </div>
      <nav className="ss-nav">
        {!scoped.length && (
          <Empty text="No agent runs yet. They appear once tick or chat starts an agent." />
        )}
        <Group
          label="Stage agents"
          icon="agent"
          rows={scoped.filter((run) => STAGE_SOURCES.has(run.source)).map(runRow)}
        />
        <Group label="Workers" icon="workers" rows={workerRows} />
        <Group
          label="Chat"
          icon="chat"
          rows={scoped.filter((run) => !STAGE_SOURCES.has(run.source)).map(runRow)}
        />
        <Group
          label="System"
          icon="terminal"
          rows={[
            <NavRow
              key="tick"
              on={view === "tick"}
              lead={<RunsIcon name="terminal" className="ss-state sys" />}
              title="Tick log"
              meta="loop.log"
              onClick={() => onPick("tick")}
            />,
            <NavRow
              key="audit"
              on={view === "audit"}
              lead={<RunsIcon name="audit" className="ss-state sys" />}
              title="Audit events"
              meta={job ? `audit.log · ${job}` : "audit.log"}
              onClick={() => onPick("audit")}
            />,
          ]}
        />
      </nav>
    </aside>
  );
}
