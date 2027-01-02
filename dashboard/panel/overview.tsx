import { useState } from "react";
import { Button, Heading, Section } from "@/panel/parts.tsx";
import { selectJob } from "@/render/actions.ts";
import { request } from "@/store/payloads.ts";
import { pollBoard } from "@/store/poll.ts";
import type { BoardView, Proposal } from "@/store/types.ts";

function ProposalBox({ boardView, proposal }: { boardView: BoardView; proposal: Proposal }) {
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
        <Button label="Discard" className="btn ghost" onClick={() => void run("discardpipe")} />
      </div>
    </div>
  );
}

export function Overview({ boardView }: { boardView: BoardView }) {
  const { definition } = boardView;
  const waiting = boardView.jobs.filter((job) => job.needs !== null);
  return (
    <>
      {waiting.length > 0 && (
        <Section>
          <Heading text="Needs you" count={waiting.length} />
          <div className="list">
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
          </div>
        </Section>
      )}
      {boardView.proposal && (
        <Section>
          <Heading text="Pipeline change" />
          <ProposalBox boardView={boardView} proposal={boardView.proposal} />
        </Section>
      )}
      <Section>
        <Heading text="About this board" />
        <p className="pd">{definition.intro}</p>
        {!boardView.jobs.length && (
          <p className="pd empty">No jobs yet. Ask an agent to run it, or type below.</p>
        )}
      </Section>
    </>
  );
}
