import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Job, jobdir } from "../state.ts";

const TASKS_FILE = "tasks.md";
const CHECKBOX = /^\s*- \[(?<mark>[ xX])\]/gm;

/** Ticked and total checkboxes in the job's tasks.md, `[0, 0]` when it has none. */
export function taskCounts(jid: string): [ticked: number, total: number] {
  const path = join(jobdir(jid), TASKS_FILE);
  if (!existsSync(path)) {
    return [0, 0];
  }
  const marks = [...readFileSync(path, "utf8").matchAll(CHECKBOX)].map(
    (match) => match.groups?.["mark"],
  );
  return [marks.filter((mark) => mark !== " ").length, marks.length];
}

/** The progress to show: tasks.md, unless the agent reported more with `job progress`. */
export function shownProgress(job: Job): number[] {
  const [ticked, total] = taskCounts(job.id);
  const [reported = 0] = job.progress;
  return total && ticked >= reported ? [ticked, total] : job.progress;
}
