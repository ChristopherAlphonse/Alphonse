import { useEffect } from "react";
import { requireElement } from "@/lib/dom.ts";
import { selectJob } from "@/render/actions.ts";
import { applyScale } from "@/render/canvas.ts";
import { currentView, isVisible, jobStatus, useBoardState } from "@/store/state.ts";
import type { BoardView, Job, Stage } from "@/store/types.ts";

const COMPACT_COLUMN_WIDTH = "180px";

const STAGE_NEEDS_HUMAN = "needs-human";
const STAGE_GATE = "gate";
const STAGE_REJECTED = "rejected";
const STAGE_BUILD = "build";
const STAGE_READY = "ready";

function stageIdFor(boardView: BoardView, job: Job): string {
  if (job.stage === STAGE_NEEDS_HUMAN) {
    return job.parkedFrom ?? boardView.definition.homeStage;
  }
  if (job.stage === STAGE_GATE) {
    return STAGE_BUILD;
  }
  if (job.stage === STAGE_REJECTED) {
    return STAGE_READY;
  }
  return job.stage;
}

const repoLabel = (job: Job): string => job.repo?.split("/").pop() ?? "";

function namesStage(text: string, stage: Stage): boolean {
  const words = new Set(text.toLowerCase().split(/[^a-z0-9-]+/));
  return words.has(stage.label.toLowerCase()) || words.has(stage.id.toLowerCase());
}

function JobChip({ job, stage, open }: { job: Job; stage: Stage; open: boolean }) {
  const status = jobStatus(job);
  const latest = job.activity?.at(-1)?.text;
  const subtitle = latest && !namesStage(latest, stage) ? latest : "";
  return (
    <button
      type="button"
      data-job={job.id}
      title={job.title}
      aria-current={open ? "true" : undefined}
      className={`jobchip${status === "warn" ? " hold" : ""}${status === "bad" ? " FAIL" : ""}${open ? " on" : ""}`}
      onClick={() => selectJob(job.id)}
    >
      <i className={`dot ${status}`} />
      <div>
        <span>{job.title}</span>
        {subtitle && <small>{subtitle}</small>}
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
          <JobChip key={job.id} job={job} stage={stage} open={job.id === openId} />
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
