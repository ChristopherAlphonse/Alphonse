import { join } from "node:path";
import { need } from "../../lib/errors.ts";
import { type Job, audit, jobdir } from "../state.ts";
import { fromBuildReview } from "./justify-build-review.ts";
import { canSkipPolish } from "./polish-check.ts";
import { fromShip } from "./justify-ship.ts";
import {
  type Justify,
  fromBuild,
  fromGate,
  fromPolish,
  fromRepair,
  fromShape,
  fromSpec,
  outcome,
} from "./justify-stages.ts";
import { compOf } from "./workflow.ts";

const JUSTIFY_FROM: Record<string, Justify> = {
  shape: fromShape,
  spec: fromSpec,
  build: fromBuild,
  gate: fromGate,
  repair: fromRepair,
  "build-review": fromBuildReview,
  polish: fromPolish,
  ship: fromShip,
};

export function fromCustom(job: Job, cur: string, to: string): string {
  const status = outcome(job, cur);
  if (to === "needs-human") {
    need(status === "BLOCKED", "run `job status <id> BLOCKED <why>` first");
    job.note = job.outcome?.why || job.note;
  } else {
    need(status === "READY", "run `job status <id> READY` first");
  }
  return to;
}

export function justify(job: Job, cur: string, to: string): string {
  const dir = jobdir(job.id);
  const roundDir = join(dir, `round-${job.round}`);
  let real: string;
  if (cur in compOf(job).custom) {
    real = fromCustom(job, cur, to);
  } else {
    real = JUSTIFY_FROM[cur]?.(job, dir, roundDir, to) ?? to;
  }
  if (real === "build") {
    job.polished = false;
  }
  if (real === "polish" && canSkipPolish(job)) {
    job.polished = true;
    real = compOf(job).next["polish"] ?? "ready";
    audit("polish-skip", job.id, `nothing to clean, on to ${real}`);
  }
  return real;
}
