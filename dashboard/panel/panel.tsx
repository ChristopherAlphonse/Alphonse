import { useLayoutEffect, useRef } from "react";
import { JobView } from "@/panel/job-view.tsx";
import { Overview } from "@/panel/overview.tsx";
import { currentJob, currentView, useBoardState } from "@/store/state.ts";

function restoreLostFocus(openJobId: string | null, closedJobId: string | null): void {
  if (document.activeElement !== document.body) {
    return;
  }
  const target = openJobId
    ? document.querySelector<HTMLElement>("#panel .iconbtn")
    : document.querySelector<HTMLElement>(
        `#lanes .jobchip[data-job="${CSS.escape(closedJobId ?? "")}"]`,
      );
  target?.focus();
}

export function Panel() {
  const app = useBoardState();
  const shownJobId = useRef<string | null>(null);
  const job = app.activeBoardId ? currentJob() : undefined;
  const openJobId = job?.id ?? null;
  useLayoutEffect(() => {
    if (shownJobId.current !== openJobId) {
      restoreLostFocus(openJobId, shownJobId.current);
      shownJobId.current = openJobId;
    }
  }, [openJobId]);
  if (!app.activeBoardId) {
    return null;
  }
  const boardView = currentView();
  return job ? (
    <JobView key={`${boardView.definition.id}:${job.id}`} job={job} boardView={boardView} />
  ) : (
    <Overview key={boardView.definition.id} boardView={boardView} />
  );
}
