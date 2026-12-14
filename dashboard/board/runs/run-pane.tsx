import {
  duration,
  status,
  steps,
  toolSummary,
  type Run,
  type Step,
} from "@/board/sessions-data.ts";
import { RunsIcon } from "@/board/runs/icons.tsx";
import { Empty, Feed, PaneHeader, Pill } from "@/board/runs/pane.tsx";
import { FullTokens } from "@/board/runs/stats.tsx";
import { runTitle } from "@/board/runs/titles.ts";

function CallRow({ step, run, agentFilter }: { step: Step; run: Run; agentFilter: string }) {
  const { call, output } = step;
  const failed = output?.kind === "error";
  const agent = call && call.agent !== "main" && !agentFilter ? run.agents[call.agent]?.label : "";
  const orphan = failed ? "error" : "output";
  return (
    <details className={failed ? "ss-call failed" : "ss-call"}>
      <summary>
        <RunsIcon name="chevron" className="ss-chevron" />
        <span className="ss-tool">{call ? call.title || "tool" : orphan}</span>
        <span className="ss-call-text">
          {call ? toolSummary(call.body) : (output?.body.split("\n")[0] ?? "")}
        </span>
        {agent && <span className="ss-agent">{agent}</span>}
        {failed && <span className="ss-badge bad">failed</span>}
      </summary>
      {call && (
        <>
          <div className="ss-label">Input</div>
          <pre>{call.body}</pre>
        </>
      )}
      {output && (
        <>
          <div className="ss-label">{failed ? "Error" : "Output"}</div>
          <pre>{output.body || "(empty)"}</pre>
        </>
      )}
    </details>
  );
}

function MessageRow({ step, run, agentFilter }: { step: Step; run: Run; agentFilter: string }) {
  const event = step.text;
  return (
    <div className="ss-msg">
      {event && event.agent !== "main" && !agentFilter && (
        <span className="ss-agent">{run.agents[event.agent]?.label ?? event.agent}</span>
      )}
      <div className="ss-msg-text">{event?.body ?? ""}</div>
    </div>
  );
}

export function RunPane({
  run,
  job,
  agentFilter,
  onClearAgent,
  onClose,
}: {
  run: Run | null;
  job: string;
  agentFilter: string;
  onClearAgent: () => void;
  onClose: () => void;
}) {
  if (!run) {
    return (
      <>
        <PaneHeader title="Sessions" onClose={onClose} />
        <Empty text="Pick a run to see what its agent did." center />
      </>
    );
  }
  const worker = agentFilter ? run.agents[agentFilter] : undefined;
  const state = worker?.status ?? status(run);
  const shown = steps(run.events.filter((event) => !agentFilter || event.agent === agentFilter));
  return (
    <>
      <PaneHeader
        title={worker ? worker.label : runTitle(run, job)}
        onClose={onClose}
        pills={
          <>
            <Pill label={run.harness} />
            {run.model && <Pill label={run.model} />}
            {worker && (
              <button type="button" className="ss-back" onClick={onClearAgent}>
                {`← ${runTitle(run, job)}`}
              </button>
            )}
          </>
        }
        aside={
          <>
            <span className="ss-time">
              <RunsIcon name="clock" />
              <span>{duration(run)}</span>
            </span>
            <Pill label={state} className={`state ${state.split(" ")[0] ?? ""}`} />
          </>
        }
        below={<FullTokens tokens={worker ? worker.tokens : run.tokens} harness={run.harness} />}
      />
      <Feed>
        {shown.map((step, index) =>
          step.text ? (
            <MessageRow key={index} step={step} run={run} agentFilter={agentFilter} />
          ) : (
            <CallRow key={index} step={step} run={run} agentFilter={agentFilter} />
          ),
        )}
        {!shown.length && (
          <Empty
            text={run.live ? "Waiting for the agent's first event…" : "No events recorded."}
            center
          />
        )}
      </Feed>
    </>
  );
}
