import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { replaceFile } from "../../lib/plain-file.ts";
import { join } from "node:path";
import { need } from "../../lib/errors.ts";
import { enforce } from "../logic/enforce.ts";
import { justify } from "../logic/justify.ts";
import { justifyReview } from "../logic/justify-review.ts";
import { specForward, workflowOf } from "../logic/workflow.ts";
import {
  SPEC_FILE,
  STATE,
  audit,
  fileSha,
  isHuman,
  jobdir,
  loadJob,
  now,
  saveJob,
} from "../state.ts";
import { announceBoard, fromChatBar, humanOnly, serialized } from "./shared.ts";

const MS_PER_MINUTE = 60_000;

const OWNER_ONLY = 0o600;

export const ACT_MINUTES = 30;

const ACT_FILE = join(STATE, "act-until");

function actUntil(): string {
  try {
    const until = readFileSync(ACT_FILE, "utf8").trim();
    return until > now() ? until : "";
  } catch {
    return "";
  }
}

export function cmdAct(state: string): void {
  need(state === "on" || state === "off", "usage: act on|off");
  need(fromChatBar() || isHuman(), "act changes only from the board's chat bar or the board");
  if (state === "on") {
    const until = new Date(Date.now() + ACT_MINUTES * MS_PER_MINUTE)
      .toISOString()
      .replace(/\.\d{3}Z$/, "Z");
    mkdirSync(STATE, { recursive: true });
    replaceFile(ACT_FILE, `${until}\n`, OWNER_ONLY);
  } else {
    rmSync(ACT_FILE, { force: true });
  }
  audit(`act-${state}`, "", actUntil());
  console.log(state === "on" ? `act mode on until ${actUntil()}` : "act mode off");
}

export function cmdApprove(jid: string, what: string): void {
  serialized(() => {
    humanOnly();
    need(what === "spec", "only the spec is approved here, commits go through `commit`");
    const job = loadJob(jid);
    enforce(job);
    const cur = job.stage;
    need(cur === "spec", `${jid} is at ${cur}`);
    need(existsSync(join(jobdir(jid), SPEC_FILE)), "spec.md missing");
    const to = specForward(job);
    // Record approval, then complete the spec -> build transition atomically so a recorded approval can never be left sitting at spec.
    job.approvals.spec = now();
    job.approvals.spec_sha = fileSha(join(jobdir(jid), SPEC_FILE));
    const real = workflowOf(job) === "build" ? justify(job, cur, to) : justifyReview(job, cur, to);
    job.stage = real;
    saveJob(job);
    audit("approve", jid, "spec");
    audit("advance", jid, `${cur} -> ${real}`);
    console.log(`${jid}: ${cur} -> ${real}`);
    announceBoard();
  });
}
