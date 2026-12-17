import { localTime, twelveHourLine, type AuditLine } from "@/board/sessions-data.ts";
import { Empty, Feed, PaneFacts } from "@/board/runs/pane.tsx";

export function TickPane({ lines }: { lines: string[] }) {
  return (
    <>
      <PaneFacts>The last 400 lines of loop.log</PaneFacts>
      <Feed>
        <pre className="ss-log">
          {lines.map(twelveHourLine).join("\n") ||
            "loop.log is empty or missing: the tick loop has not run here."}
        </pre>
      </Feed>
    </>
  );
}

export function AuditPane({ lines, job }: { lines: AuditLine[]; job: string }) {
  return (
    <>
      <PaneFacts>{job ? `Who moved ${job}, newest last` : "Who moved what, newest last"}</PaneFacts>
      <Feed>
        {lines.map((line, index) => (
          <div className="ss-audit" key={index}>
            <time>{localTime(line.ts)}</time>
            <span className={`ss-actor ${line.actor}`}>{line.actor}</span>
            <b>{line.action}</b>
            <span>{[line.job, line.detail].filter(Boolean).join(" · ")}</span>
          </div>
        ))}
        {!lines.length && <Empty text="No audit events." center />}
      </Feed>
    </>
  );
}
