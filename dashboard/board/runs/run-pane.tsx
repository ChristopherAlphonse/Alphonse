import { status, steps, toolSummary, type Run, type Step } from "@/board/sessions-data.ts";
import { RunsIcon } from "@/board/runs/icons.tsx";
import { Empty, Feed, PaneFacts } from "@/board/runs/pane.tsx";
import { toolMixLines } from "@/board/runs/stats.tsx";

function CallRow({ step }: { step: Step }) {
  const { call, output } = step;
  const failed = output?.kind === "error";
  const orphan = failed ? "error" : "output";
  return (
    <details className={failed ? "ss-call failed" : "ss-call"}>
      <summary>
        <RunsIcon name="chevron" className="ss-chevron" />
        <span className="ss-tool">{call ? call.title || "tool" : orphan}</span>
        <span className="ss-call-text">
          {call ? toolSummary(call.body) : (output?.body.split("\n")[0] ?? "")}
        </span>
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

function MessageRow({ step }: { step: Step }) {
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
      <div className="ss-msg-text">{event?.body ?? ""}</div>
    </div>
  );
}

export function RunPane({ run }: { run: Run | null }) {
  if (!run) {
    return <Empty text="Pick a run to see what its agent did." center />;
  }
  const shown = steps(run.events);
  const facts = [
    run.harness,
    status(run),
    run.compactions ? `${run.compactions} compacted` : "",
  ].filter(Boolean);
  const mix = toolMixLines(run.toolMix);
  return (
    <>
      <PaneFacts>
        <span>{facts.join(" · ")}</span>
        {mix.map((line) => (
          <span key={line} className="ss-mix">
            {line}
          </span>
        ))}
      </PaneFacts>
      <Feed>
        {shown.map((step, index) =>
          step.text ? <MessageRow key={index} step={step} /> : <CallRow key={index} step={step} />,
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
