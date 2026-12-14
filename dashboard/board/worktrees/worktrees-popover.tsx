import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { age, type WorktreeReport, type WorktreeRow } from "@/board/worktrees/report.ts";
import { removeWorktree, useWorktreeReport } from "@/board/worktrees/use-worktree-report.ts";
import { Icon } from "@/components/icon.tsx";
import { popovers, showPopover, usePopover } from "@/lib/popovers.ts";

const BRANCH_ICON = [
  "M18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  "M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  "M6 3v12",
  "M18 9a9 9 0 0 1-9 9",
];
const COLUMNS = ["Worktree", "Job", "State", "vs base", "Last commit", "Flags", ""];

function Row({
  row,
  confirming,
  onRemove,
}: {
  row: WorktreeRow;
  confirming: boolean;
  onRemove: () => void;
}) {
  return (
    <tr className={row.flags.length && !row.main ? "wt-attn" : undefined}>
      <td className="wt-path">
        <b>{row.main ? `${row.branch} (main checkout)` : row.branch}</b>
        <small>{row.path}</small>
      </td>
      <td>{row.jobLabel || (row.main ? "" : "none")}</td>
      <td className={row.dirty ? "wt-warn" : undefined}>
        {row.dirty ? `${row.dirty} changed` : "clean"}
      </td>
      <td>{row.main ? "" : `+${row.ahead} / -${row.behind}`}</td>
      <td className="wt-last">
        <span>{row.subject}</span>
        <small>{`${row.head} ${age(row.ageDays)}`.trim()}</small>
      </td>
      <td className="wt-flags">{row.flags.join(", ")}</td>
      <td>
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
    const count = report.rows.length;
    const label = report.attention
      ? `${count} worktrees, ${report.attention} need a look`
      : `${count} worktrees`;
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
  return (
    <>
      {createPortal(<ButtonContent report={report} />, button)}
      <p className="sync-head">
        {`Every worktree of this repository, compared with ${report.base}. Read-only.`}
      </p>
      <div className="wt-bar">
        <button
          type="button"
          className="sync-run"
          onClick={() => {
            setNotice("");
            void refresh();
          }}
        >
          Refresh
        </button>
        {notice && <span className="sync-head">{notice}</span>}
      </div>
      <table className="wt-table">
        <tbody>
          <tr>
            {COLUMNS.map((column) => (
              <th key={column}>{column}</th>
            ))}
          </tr>
          {report.rows.map((row) => (
            <Row
              key={row.path}
              row={row}
              confirming={confirming === row.path}
              onRemove={() => void remove(row.path)}
            />
          ))}
        </tbody>
      </table>
    </>
  );
}
