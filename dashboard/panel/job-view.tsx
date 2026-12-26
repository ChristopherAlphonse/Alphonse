import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Button, Chip, Heading, Section, Stats } from "@/panel/parts.tsx";
import { closeJob, postAction } from "@/render/actions.ts";
import { openFileEditor } from "@/render/file.ts";
import { editorKeyFor, state } from "@/store/state.ts";
import type { BoardView, Job, Needs } from "@/store/types.ts";

const NOTE_ROWS = 2;
const GIT_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10"/><path d="M18 9c0 5-12 3-12 8"/></svg>';

const POST_NOTES: Record<string, string> = {
  requested:
    "Post requested. The agent posts comments.md to the merge request; this shows Posted when posted.md appears.",
  posted: "Posted. See posted.md under Files for the links.",
};

function ClampedReason({ text }: { text: string }) {
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const element = paragraph.current;
    setClipped(element !== null && element.scrollHeight > element.clientHeight);
  }, [text]);
  return (
    <>
      <p ref={paragraph} className={expanded ? "why" : "why clamp"}>
        {text}
      </p>
      {(clipped || expanded) && (
        <button type="button" className="link-btn" onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}

function NeedsCallout({ needs, job, boardView }: { needs: Needs; job: Job; boardView: BoardView }) {
  return (
    <div className="callout amber">
      <b>Needs you</b>
      <ClampedReason key={needs.why} text={needs.why} />
      {needs.todo.trim() && <p>{needs.todo}</p>}
      <Button
        label={needs.action}
        className="btn"
        onClick={() => void postAction(boardView.definition.humanActionPath(job), { id: job.id })}
      />
      {job.canRestoreAudit && (
        <Button
          label="Restore audit history"
          className="btn ghost"
          onClick={() => void postAction("restoreaudit", { id: job.id })}
        />
      )}
    </div>
  );
}

function OpenPr({ job }: { job: Job }) {
  const opening = job.openPrPending === true;
  return (
    <div className="actions">
      <Button
        label={job.prUrl ? "Update PR/MR" : "Open PR/MR"}
        className="btn ghost"
        disabled={opening}
        onClick={() => void postAction("openpr", { id: job.id })}
      />
      {job.prUrl && (
        <a href={job.prUrl} target="_blank" rel="noreferrer">
          {job.prUrl}
        </a>
      )}
    </div>
  );
}

function PostComments({ job }: { job: Job }) {
  const primary = job.needs === null;
  return (
    <Section>
      <Heading text="Comments" />
      <p className="pd">
        {POST_NOTES[job.postState ?? ""] ??
          "comments.md is written and nothing has been posted yet."}
      </p>
      {job.canPost && (
        <div className="actions">
          <Button
            label="Post comments"
            className={primary ? "btn" : "btn ghost"}
            onClick={() => void postAction("postcomments", { id: job.id })}
          />
        </div>
      )}
    </Section>
  );
}

function ReviewHandoff({ job }: { job: Job }) {
  if (job.reviewJob) {
    return (
      <Section>
        <Heading text="Review" />
        <p className="pd">{`Review job: ${job.reviewJob}`}</p>
      </Section>
    );
  }
  return (
    <Section>
      <Heading text="Review" />
      <p className="pd">
        Start a full review of this branch: several reviewers, then reconcile and verify.
      </p>
      <div className="actions">
        <Button
          label="Review this branch"
          className="btn ghost"
          onClick={() => void postAction("reviewbranch", { id: job.id })}
        />
      </div>
    </Section>
  );
}

function Disclosure({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <details className="sec more">
      <summary>{summary}</summary>
      {children}
    </details>
  );
}

function Skills({ job }: { job: Job }) {
  const names = [job.stageSkill, ...job.stack].filter((name) => name);
  return (
    <Disclosure
      summary={
        <>
          Skills
          {names.length > 0 && <span className="c">{String(names.length)}</span>}
        </>
      }
    >
      <div className="tags">
        {names.map((name, index) => (
          <span key={index} className="tag">
            {name}
          </span>
        ))}
        {!names.length && <span className="pd empty">No skill for this stage</span>}
      </div>
    </Disclosure>
  );
}

function StageNote({ job }: { job: Job }) {
  const note = useRef<HTMLTextAreaElement>(null);
  const saved = job.briefs?.[job.stage] ?? "";
  return (
    <Disclosure
      summary={
        <>
          Stage note
          {saved && <span className="c">saved</span>}
        </>
      }
    >
      <textarea
        key={`${job.id}:${job.stage}:${saved}`}
        ref={note}
        rows={NOTE_ROWS}
        placeholder={`Note for the ${job.stage} stage. The next agent follows it.`}
        defaultValue={saved}
      />
      <div className="actions">
        <Button
          label="Save note"
          className="btn ghost"
          onClick={() =>
            void postAction("brief", { id: job.id, stage: job.stage, text: note.current?.value })
          }
        />
      </div>
    </Disclosure>
  );
}

function FileRow({ fileName, open }: { fileName: string; open: boolean }) {
  return (
    <button
      type="button"
      className={`lrow${open ? " on" : ""}`}
      title="Open in the editor"
      onClick={() => void openFileEditor(fileName)}
    >
      <span className="dot file" />
      <div className="rt">
        <div className="rn">{fileName}</div>
      </div>
    </button>
  );
}

const spentStat = (job: Job): [string, string][] => (job.spent ? [[job.spent, "spent"]] : []);

export function JobView({ job, boardView }: { job: Job; boardView: BoardView }) {
  const { definition } = boardView;
  const latest = job.activity?.at(-1);
  const place = definition.place(job);
  const statusRows = definition.statusBits(job).filter((bits) => bits.length);
  return (
    <>
      <Section>
        <div className="ph">
          <Button
            label="←"
            ariaLabel="Back to the board overview"
            className="iconbtn"
            onClick={closeJob}
          />
          <span className="kindlabel">{definition.kind}</span>
        </div>
        <h2 className="pt">{job.title}</h2>
        <p className={latest ? "pd" : "pd empty"}>{latest ? `now: ${latest.text}` : job.id}</p>
        {place && (
          <div className="pp">
            <span dangerouslySetInnerHTML={{ __html: GIT_ICON }} />
            <span>{place}</span>
          </div>
        )}
        {job.canOpenPr && <OpenPr job={job} />}
        <div className="gap" />
        <Stats pairs={[...definition.stats(job), ...spentStat(job)]} />
      </Section>
      {job.needs && (
        <Section>
          <NeedsCallout needs={job.needs} job={job} boardView={boardView} />
        </Section>
      )}
      {(job.canReview || job.reviewJob) && <ReviewHandoff job={job} />}
      {job.postState && <PostComments job={job} />}
      {statusRows.length > 0 && (
        <Section>
          <Heading text="Status" />
          {statusRows.map((bits, row) => (
            <div className="row" key={row}>
              {bits.map((bit, index) => (
                <Chip key={index} text={bit.text} className={bit.cls ?? ""} />
              ))}
            </div>
          ))}
        </Section>
      )}
      <Section>
        <Heading text="Files" count={job.files.length} />
        <div className="list">
          {job.files.map((fileName) => (
            <FileRow
              key={fileName}
              fileName={fileName}
              open={state.editorsByKey.has(editorKeyFor(definition.id, job.id, fileName))}
            />
          ))}
        </div>
      </Section>
      <Skills job={job} />
      <StageNote job={job} />
    </>
  );
}
