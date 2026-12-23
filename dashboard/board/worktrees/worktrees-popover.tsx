import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  age,
  placeText,
  shortPath,
  shownFlags,
  type WorktreeReport,
  type WorktreeRow,
  worktreesLabel,
} from "@/board/worktrees/report.ts";
import { removeWorktree, useWorktreeReport } from "@/board/worktrees/use-worktree-report.ts";
import { Icon } from "@/components/icon.tsx";
import { popovers, showPopover, usePopover } from "@/lib/popovers.ts";
import { jobPlace, useBoardState } from "@/store/state.ts";

const BRANCH_ICON = [
  "M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  "M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  "M6 3v12",
  "M18 9a9 9 0 0 1-9 9",
];
const REFRESH_ICON = [
  "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8",
  "M21 3v5h-5",
  "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16",
  "M8 16H3v5",
];
const COLUMNS = ["Branch", "Job", "Changes", "Ahead / behind", "Last commit", ""];

function JobCell({ job }: { job: WorktreeRow["job"] }) {
  useBoardState();
  if (!job) {
    return <span className="wt-dim">none</span>;
  }
  const place = jobPlace(job.id);
  return (
    <>
      <span>{job.id}</span>
      <small className="wt-place">{placeText(place) || job.stage}</small>
    </>
  );
}

function Row({
  row,
  root,
  confirming,
  onRemove,
}: {
  row: WorktreeRow;
  root: string;
  confirming: boolean;
  onRemove: () => void;
}) {
  const flags = shownFlags(row.flags);
  return (
    <tr>
      <td>
        <span className="wt-name">
          <b>{row.branch}</b>
          {row.main && <span className="chip">main checkout</span>}
          {flags.map((flag) => (
            <span key={flag} className="chip wt-flag">
              {flag}
            </span>
          ))}
        </span>
        <small title={row.path}>{shortPath(row.path, root)}</small>
      </td>
      <td>{row.main ? null : <JobCell job={row.job} />}</td>
      <td>
        {row.dirty ? (
          <span className="chip wt-changed">{`${row.dirty} changed`}</span>
        ) : (
          <span className="wt-dim">clean</span>
        )}
      </td>
      <td className="wt-num">{row.main ? null : `↑${row.ahead} ↓${row.behind}`}</td>
      <td>
        <span title={row.subject}>{row.subject}</span>
        <small>{[row.head, age(row.ageDays)].filter(Boolean).join(" · ")}</small>
      </td>
      <td className="wt-act">
        {row.removable && (
          <button type="button" className="sync-run" onClick={onRemove}>
            {confirming ? "Confirm remove" : "Remove"}
          </button>
        )}
      </td>
    </tr>
  );
}

function ButtonContent({ report }: { report: WorktreeReport }) {
  return (
    <>
      <Icon paths={BRANCH_ICON} />
      <span className="wt-label">Worktrees</span>
      <span className="wt-count">{report.rows.length}</span>
      {report.attention > 0 && <span className="wt-dot" />}
    </>
  );
}

export function WorktreesPopover({
  button,
  popover,
}: {
  button: HTMLElement;
  popover: HTMLElement;
}) {
  const open = usePopover("worktrees");
  const { report, refresh } = useWorktreeReport(open);
  const [confirming, setConfirming] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    button.onclick = popovers.toggleWorktrees;
    return () => {
      button.onclick = null;
    };
  }, [button]);

  useEffect(() => {
    showPopover(popover, button, open);
    button.setAttribute("aria-expanded", String(open));
  }, [open, button, popover]);

  useEffect(() => {
    button.hidden = !report;
    if (!report) {
      return;
    }
    const label = worktreesLabel(report.rows.length, report.attention);
    button.className = report.attention ? "wt-attn-btn" : "";
    button.title = label;
    button.setAttribute("aria-label", label);
  }, [report, button]);

  const remove = async (path: string) => {
    if (confirming !== path) {
      setConfirming(path);
      return;
    }
    setConfirming("");
    setNotice(await removeWorktree(path));
    await refresh();
  };

  if (!report) {
    return null;
  }
  const root = report.rows.find((row) => row.main)?.path ?? "";
  return (
    <>
      {createPortal(<ButtonContent report={report} />, button)}
      <div className="wt-bar">
        <b>Worktrees</b>
        <span className="wt-dim">{`Compared with ${report.base}`}</span>
        <button
          type="button"
          className="wt-refresh"
          title="Refresh"
          aria-label="Refresh"
          onClick={() => {
            setNotice("");
            void refresh();
          }}
        >
          <Icon paths={REFRESH_ICON} />
        </button>
      </div>
      {notice && <p className="wt-notice">{notice}</p>}
      <table className="wt-table">
        <thead>
          <tr>
            {COLUMNS.map((column) => (
              <th key={column}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {report.rows.map((row) => (
            <Row
              key={row.path}
              row={row}
              root={root}
              confirming={confirming === row.path}
              onRemove={() => void remove(row.path)}
            />
          ))}
        </tbody>
      </table>
    </>
  );
}
