import { existsSync, rmSync } from "node:fs";
import { replaceFile } from "../../lib/plain-file.ts";
import { join } from "node:path";
import { formatJson, readJson } from "../../lib/json.ts";
import { obj, txt } from "../../lib/value.ts";
import { type Job, audit, fileSha, jobdir, loadJob, now } from "../state.ts";

const STALL_FILE = "stalled.json";
const MAX_REASON_CHARS = 300;

const stallPath = (jid: string): string => join(jobdir(jid), STALL_FILE);

/** The hash of job.json: a job moved when it differs. */
export const jobSha = (jid: string): string => fileSha(join(jobdir(jid), "job.json"));

type Stall = { stage: string; reason: string };

/**
 * Why the loop stopped running this job, or null while it may run. The record names the exact
 * job.json it was made for, so any change to the job (a status, a note, a move) releases it.
 */
export function stallOf(job: Job): Stall | null {
  const path = stallPath(job.id);
  if (!existsSync(path)) {
    return null;
  }
  const record = obj(readJson(path));
  return record["sha"] === jobSha(job.id)
    ? { stage: txt(record["stage"]), reason: txt(record["reason"]) }
    : null;
}

/** Holds the job until it changes or the user clicks Try again. */
export function markStalled(jid: string, reason: string): void {
  const { stage } = loadJob(jid);
  const line = reason.replace(/\s+/g, " ").trim().slice(0, MAX_REASON_CHARS);
  replaceFile(stallPath(jid), formatJson({ sha: jobSha(jid), stage, reason: line, ts: now() }));
  audit("stall", jid, `${stage}: ${line}`);
}

export const clearStall = (jid: string): void => rmSync(stallPath(jid), { force: true });
