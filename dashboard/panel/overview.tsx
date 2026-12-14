import { useState } from "react";
import { BoardIcon } from "@/components/board-icon.tsx";
import { Button, Heading, Section, Stats } from "@/panel/parts.tsx";
import { selectJob } from "@/render/actions.ts";
import { request } from "@/store/payloads.ts";
import { pollBoard } from "@/store/poll.ts";
import { isFinished, isVisible } from "@/store/state.ts";
import type { BoardView, Job, Proposal } from "@/store/types.ts";

function stateClass(job: Job): string {
  if (job.needs !== null) {
    return "warn";
  }
  if (job.gate === "FAIL" || Number(job.report.BLOCKERS) > 0) {
    return "bad";
  }
  if (isFinished(job)) {
    return "done";
  }
  return "ok";
}

function ListRow({ job }: { job: Job }) {
  return (
    <button type="button" className="lrow" onClick={() => selectJob(job.id)}>
      <span className={`dot ${stateClass(job)}`} />
      <div className="rt">
        <div className="rn">{job.title}</div>
        <div className="rd">
          {`${job.id} at ${job.stage}${job.needs !== null ? ", waiting on you" : ""}`}
        </div>
      </div>
      <span className="rc">{`${job.files.length} files`}</span>
    </button>
  );
}

function ProposalBox({ boardView, proposal }: { boardView: BoardView; proposal: Proposal }) {
  // null shows the default line; an answer from Apply or Discard replaces it.
  const [answer, setAnswer] = useState<string | null>(null);
  const boardId = boardView.definition.id;
  const run = async (action: "applypipe" | "discardpipe") => {
    try {
      const response = await request(`/api/${boardId}/${action}`, {
        method: "POST",
        body: JSON.stringify({ id: "" }),
      });
      setAnswer(
        response.ok ? "" : "Refused: the pipeline changed, or a job sits in a stage this removes.",
      );
    } catch {
      setAnswer("offline");
    }
    await pollBoard(boardId);
  };
  const defaultLine = proposal.isStale
    ? "The pipeline changed after this was prepared. Discard it and ask again."
    : "Nothing changes until you click Apply.";
  return (
    <div className="callout">
      <b>Waiting for you</b>
      {proposal.operations.map((operation, index) => (
        <p key={index}>{operation}</p>
      ))}
      <div className="porder">
        {(proposal.stageOrderByBoard[boardId] ?? []).map((stageId) => (
          <span
            key={stageId}
            className={`pchip${proposal.changedStageIds.includes(stageId) ? " new" : ""}`}
          >
            {boardView.builtInStages.find((stage) => stage.id === stageId)?.label ?? stageId}
          </span>
        ))}
      </div>
      <p className="pmsg">{answer ?? defaultLine}</p>
      <div className="row">
        <Button
          label="Apply"
          className="btn go"
          disabled={proposal.isStale}
          onClick={() => void run("applypipe")}
        />
        <Button label="Discard" className="btn" onClick={() => void run("discardpipe")} />
      </div>
    </div>
  );
}

export function Overview({ boardView }: { boardView: BoardView }) {
  const { definition } = boardView;
  const waiting = boardView.jobs.filter((job) => job.needs !== null);
  const visible = boardView.jobs.filter((job) => isVisible(boardView, job));
  return (
    <>
      <Section>
        <div className="ph">
          <BoardIcon boardId={definition.id} />
          <span className="kindlabel">Board</span>
        </div>
        <h2 className="pt">{definition.label}</h2>
        <p className="pd">{definition.intro}</p>
        <div className="gap" />
        <Stats
          pairs={[
            [waiting.length, "need you"],
            [boardView.jobs.filter(isFinished).length, "done"],
          ]}
        />
      </Section>
      {boardView.proposal && (
        <Section>
          <Heading text="Pipeline change" />
          <ProposalBox boardView={boardView} proposal={boardView.proposal} />
        </Section>
      )}
      {waiting.length > 0 && (
        <Section>
          <Heading text="Needs you" count={waiting.length} />
          {waiting.map((job) => (
            <button
              type="button"
              key={job.id}
              className="callout"
              onClick={() => selectJob(job.id)}
            >
              <b>{job.title}</b>
              <span>{job.needs.action}</span>
            </button>
          ))}
        </Section>
      )}
      <Section>
        <Heading text="Jobs" />
        {visible.length ? (
          <div className="list">
            {visible.map((job) => (
              <ListRow key={job.id} job={job} />
            ))}
          </div>
        ) : (
          <p className="pd empty">No jobs yet. Ask an agent to run it, or type below.</p>
        )}
      </Section>
    </>
  );
}
