import { JobView } from "@/panel/job-view.tsx";
import { Overview } from "@/panel/overview.tsx";
import { currentJob, currentView, useBoardState } from "@/store/state.ts";

export function Panel() {
  const app = useBoardState();
  if (!app.activeBoardId) {
    return null;
  }
  const boardView = currentView();
  const job = currentJob();
  return job ? (
    <JobView key={`${boardView.definition.id}:${job.id}`} job={job} boardView={boardView} />
  ) : (
    <Overview key={boardView.definition.id} boardView={boardView} />
  );
}
