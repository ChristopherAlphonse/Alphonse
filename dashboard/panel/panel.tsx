import { JobView } from "@/panel/job-view.tsx";
import { Overview } from "@/panel/overview.tsx";
import { currentJob, currentView, useBoardState } from "@/store/state.ts";

/** The side panel: the open job, or the board's overview when none is open. */
export function Panel() {
  const app = useBoardState();
  if (!app.activeBoardId) {
    return null;
  }
  const boardView = currentView();
  const job = currentJob();
  // Keyed so switching jobs starts each one's panel fresh, as the old full redraw did.
  return job ? (
    <JobView key={`${boardView.definition.id}:${job.id}`} job={job} boardView={boardView} />
  ) : (
    <Overview key={boardView.definition.id} boardView={boardView} />
  );
}
