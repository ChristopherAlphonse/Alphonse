import { Refused, die } from "../../lib/errors.ts";
import { audit, HUMAN_STAGES, type Job, TERMINAL, jobdir, saveJob } from "../state.ts";
import { integrityProblems } from "./integrity.ts";
import { specApproved } from "./human.ts";
import { justify } from "./justify.ts";
import { specForward, workflowOf } from "./workflow.ts";

function park(job: Job, note: string): never {
  job.parked_from = job.stage;
  job.stage = "needs-human";
  job.note = note;
  saveJob(job);
  audit("violation", job.id, job.note);
  return die(`${job.id} parked on the user: ${job.note}`);
}

function reconcileApprovedSpec(job: Job): void {
  const cur = job.stage;
  let real: string;
  try {
    real = justify(job, cur, specForward(job));
  } catch (err) {
    if (!(err instanceof Refused)) {
      throw err;
    }
    return park(job, `spec approved but could not start build: ${err.message}`);
  }
  job.stage = real;
  saveJob(job);
  audit("advance", job.id, `${cur} -> ${real}`);
  console.error(`${job.id}: reconciled approved spec -> ${real}`);
}

// Fail closed: any mismatch parks the job on the user and stops the caller.
export function enforce(job: Job): void {
  if (TERMINAL.has(job.stage) || HUMAN_STAGES.has(job.stage)) {
    return;
  }
  if (job.stage === "spec" && workflowOf(job) === "build" && specApproved(job)) {
    reconcileApprovedSpec(job);
    return;
  }
  const probs = integrityProblems(job);
  if (probs.length) {
    park(job, probs.join("; "));
  }
}
