import { useEffect } from "react";
import { requireElement } from "@/lib/dom.ts";
import { selectJob } from "@/render/actions.ts";
import { applyScale } from "@/render/canvas.ts";
import { currentView, isVisible, useBoardState } from "@/store/state.ts";
import type { BoardView, Job, Stage } from "@/store/types.ts";

const COMPACT_COLUMN_WIDTH = "180px";

function stageIdFor(boardView: BoardView, job: Job): string {
  if (job.stage === "needs-human") {
    return job.parkedFrom ?? boardView.definition.homeStage;
  }
  if (job.stage === "gate") {
    return "build";
  }
  if (job.stage === "rejected") {
    return "ready";
  }
  return job.stage;
}

const repoLabel = (job: Job): string => job.repo?.split("/").pop() ?? "";

function JobChip({ job, open }: { job: Job; open: boolean }) {
  const failed = Number(job.report.BLOCKERS) > 0 || job.gate === "FAIL";
  const latest = job.activity?.at(-1)?.text;
  return (
    <button
      type="button"
      data-job={job.id}
      title={job.title}
      aria-current={open ? "true" : undefined}
      className={`jobchip${job.needs !== null ? " hold" : ""}${failed ? " FAIL" : ""}${open ? " on" : ""}`}
      onClick={() => selectJob(job.id)}
    >
      <i />
      <div>
        <span>{job.title}</span>
        {latest && <small>{latest}</small>}
      </div>
    </button>
  );
}

function StageNode({ stage, jobs, openId }: { stage: Stage; jobs: Job[]; openId: string | null }) {
  const waiting = jobs.some((job) => job.needs !== null);
  return (
    <section
      className={`node${jobs.length ? " lit" : ""}${waiting ? " hold" : ""}`}
      data-stage={stage.id}
    >
      <h3>
        {stage.label}
        <span>{jobs.length ? String(jobs.length) : ""}</span>
      </h3>
      <p>{stage.blurb}</p>
      <div className="jobs">
        {jobs.map((job) => (
          <JobChip key={job.id} job={job} open={job.id === openId} />
        ))}
      </div>
    </section>
  );
}

function useRefitWhenCanvasOrLanesResize(): void {
  useEffect(() => {
    const observer = new ResizeObserver(() => applyScale());
    observer.observe(requireElement("canvas"));
    observer.observe(requireElement("lanes"));
    return () => observer.disconnect();
  }, []);
}

export function Lanes() {
  const app = useBoardState();
  useRefitWhenCanvasOrLanesResize();
  if (!app.activeBoardId) {
    return null;
  }
  const boardView = currentView();
  const { definition } = boardView;
  const repoNames = boardView.jobs.length
    ? [...new Set(boardView.jobs.map(repoLabel))].sort()
    : [""];
  const showRepoLabels = repoNames.some(Boolean);
  return repoNames.map((repoName) => {
    const repoJobs = boardView.jobs.filter(
      (job) => repoLabel(job) === repoName && isVisible(boardView, job),
    );
    return (
      <div className="lane" key={repoName}>
        <div className={showRepoLabels ? "rowlabel repo" : "rowlabel"}>
          {repoName || definition.lane}
        </div>
        <div
          className={showRepoLabels ? "nodes compact" : `nodes cols${definition.columns}`}
          style={
            showRepoLabels
              ? {
                  gridTemplateColumns: `repeat(${definition.stages.length}, ${COMPACT_COLUMN_WIDTH})`,
                }
              : undefined
          }
        >
          {definition.stages.map((stage) => (
            <StageNode
              key={stage.id}
              stage={stage}
              jobs={repoJobs.filter((job) => stageIdFor(boardView, job) === stage.id)}
              openId={boardView.openId}
            />
          ))}
        </div>
      </div>
    );
  });
}
