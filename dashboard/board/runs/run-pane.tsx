import { status, steps, toolSummary, type Run, type Step } from "@/board/sessions-data.ts";
import { RunsIcon } from "@/board/runs/icons.tsx";
import { Empty, Feed, PaneFacts } from "@/board/runs/pane.tsx";
import { tokenLine, toolMixLines } from "@/board/runs/stats.tsx";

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
  if (event?.kind === "compact") {
    return (
      <div className="ss-compact">
        Context compacted{event.title ? ` (${event.title})` : ""}
        {event.body ? `: ${event.body}` : ""}
      </div>
    );
  }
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
  agentFilter,
  onClearAgent,
}: {
  run: Run | null;
  agentFilter: string;
  onClearAgent: () => void;
}) {
  if (!run) {
    return <Empty text="Pick a run to see what its agent did." center />;
  }
  const worker = agentFilter ? run.agents[agentFilter] : undefined;
  const state = worker?.status ?? status(run);
  const shown = steps(run.events.filter((event) => !agentFilter || event.agent === agentFilter));
  const facts = [
    run.harness,
    run.model,
    state,
    tokenLine(worker ? worker.tokens : run.tokens),
    run.compactions ? `${run.compactions} compacted` : "",
  ].filter(Boolean);
  const mix = worker ? [] : toolMixLines(run.toolMix);
  return (
    <>
      <PaneFacts>
        {worker && (
          <button type="button" className="ss-link" onClick={onClearAgent}>
            All agents
          </button>
        )}
        <span>{facts.join(" · ")}</span>
        {mix.map((line) => (
          <span key={line} className="ss-mix">
            {line}
          </span>
        ))}
      </PaneFacts>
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
