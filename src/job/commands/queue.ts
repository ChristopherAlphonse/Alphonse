import { Refused, need } from "../../lib/errors.ts";
import { enforce } from "../logic/enforce.ts";
import { hintParts } from "../logic/hint.ts";
import { openPrPending, postState, waitingOnHuman } from "../logic/human.ts";
import { integrityProblems } from "../logic/integrity.ts";
import { stallOf } from "../logic/stall.ts";
import { TERMINAL, allJobs, auditLines, config, loadJob } from "../state.ts";
import { serialized } from "./shared.ts";

const MS_PER_SECOND = 1000;

const WAIT_POLL_MS = 2000;

const MAX_WAIT_SECONDS = 3600;

const OPEN_PR_HINT =
  "the user clicked Open PR/MR and the board could not finish: read openpr-requested.md for the reason, fix it, then run `JOB openpr <id>`. Not a stage, so the TICK loop skips it";

const POST_HINT =
  "the user clicked Post comments: read comments.md and the MR's existing discussions, post comments.md once as one review through the forge MCP tool (skip anything already posted), then write posted.md with a link to each posted note. Never run it twice. Not a stage, so the TICK loop skips it";

const HINTS: Record<string, { stage: string; job: string }> = {
  post: { stage: POST_HINT, job: "" },
  openpr: { stage: OPEN_PR_HINT, job: "" },
};

export function cmdQueue(): void {
  const cap = config().concurrency;
  let running = 0;
  const lines = auditLines();
  for (let job of allJobs()) {
    const hasIntegrityProblem =
      !TERMINAL.has(job.stage) &&
      job.stage !== "needs-human" &&
      integrityProblems(job, lines).length > 0;
    if (hasIntegrityProblem) {
      try {
        serialized(() => enforce(loadJob(job.id)));
      } catch (err) {
        if (!(err instanceof Refused)) {
          throw err;
        }
        job = loadJob(job.id);
      }
    }
    const stage = job.stage;
    let action: string;
    if (openPrPending(job)) {
      action = "openpr";
    } else if (postState(job) === "requested") {
      action = "post";
    } else if (TERMINAL.has(stage)) {
      action = "done";
    } else if (waitingOnHuman(job) || stallOf(job)) {
      action = "hold";
    } else if (running < cap) {
      action = "run";
      running++;
    } else {
      action = "wait";
    }
    const hint = HINTS[action] ?? hintParts(job);
    console.log(`${action}\t${job.id}\t${stage}\t${hint.stage}\t${hint.job}`);
  }
}

export function cmdWait(seconds: string): void {
  need(
    /^\d+$/.test(seconds) && Number(seconds) > 0 && Number(seconds) <= MAX_WAIT_SECONDS,
    `wait takes a number of seconds, 1 to ${MAX_WAIT_SECONDS}`,
  );
  const held = allJobs()
    .filter(waitingOnHuman)
    .map((job) => job.id)
    .sort();
  if (!held.length) {
    console.log("nothing waits on you. Run `JOB queue`.");
    return;
  }
  const deadline = Date.now() + Number(seconds) * MS_PER_SECOND;
  while (Date.now() < deadline) {
    Bun.sleepSync(Math.min(WAIT_POLL_MS, Math.max(0, deadline - Date.now())));
    const freed = held.filter((id) => !waitingOnHuman(loadJob(id)));
    if (freed.length) {
      console.log(
        `RESUME: ${freed.join(", ")} no longer wait on the user. Run \`JOB queue\` and continue.`,
      );
      return;
    }
  }
  console.log(
    `STILL WAITING on ${held.join(", ")}. End your turn; the user's click or TICK loop resumes the job.`,
  );
}
