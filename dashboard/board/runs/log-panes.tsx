import type { AuditLine } from "@/board/sessions-data.ts";
import { Empty, Feed, PaneHeader, Pill } from "@/board/runs/pane.tsx";

export function TickPane({ lines, onClose }: { lines: string[]; onClose: () => void }) {
  return (
    <>
      <PaneHeader
        title="Tick log"
        onClose={onClose}
        pills={<Pill label="loop.log" />}
        below={<div className="ss-muted">The last 400 lines the tick CLI printed.</div>}
      />
      <Feed>
        <pre className="ss-log">
          {lines.join("\n") || "loop.log is empty or missing: the tick loop has not run here."}
        </pre>
      </Feed>
    </>
  );
}

export function AuditPane({
  lines,
  job,
  onClose,
}: {
  lines: AuditLine[];
  job: string;
  onClose: () => void;
}) {
  return (
    <>
      <PaneHeader
        title="Audit events"
        onClose={onClose}
        pills={job && <Pill label={job} />}
        below={<div className="ss-muted">Who moved what, newest last.</div>}
      />
      <Feed>
        {lines.map((line, index) => (
          <div className="ss-audit" key={index}>
            <time>{line.ts.replace("T", " ").replace("Z", "")}</time>
            <Pill label={line.actor} className={`actor ${line.actor}`} />
            <b>{line.action}</b>
            <span>{[line.job, line.detail].filter(Boolean).join(" · ")}</span>
          </div>
        ))}
        {!lines.length && <Empty text="No audit events." center />}
      </Feed>
    </>
  );
}
