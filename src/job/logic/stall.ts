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

/** A reason recorded about a job at one stage. */
export type Held = { stage: string; reason: string };

/** The start of `text` on one line, without control characters, cut to the length of a reason. */
export const reasonLine = (text: string): string =>
  text
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim()
    .slice(0, MAX_REASON_CHARS);

/**
 * Writes why a job was held to `file` in its folder. The record names the exact job.json it was
 * made for, so any later change to the job (a status, a note, a move) makes {@link readHeld} ignore it.
 */
export function writeHeld(jid: string, file: string, reason: string): Held {
  const held = { stage: loadJob(jid).stage, reason: reasonLine(reason) };
  replaceFile(join(jobdir(jid), file), formatJson({ sha: jobSha(jid), ...held, ts: now() }));
  return held;
}

/** What {@link writeHeld} recorded, or null when there is none or the job has changed since. */
export function readHeld(job: Job, file: string): Held | null {
  const path = join(jobdir(job.id), file);
  if (!existsSync(path)) {
    return null;
  }
  const record = obj(readJson(path));
  const isCurrent = record["sha"] === jobSha(job.id) && record["stage"] === job.stage;
  return isCurrent ? { stage: job.stage, reason: txt(record["reason"]) } : null;
}

/** Why the loop stopped running this job, or null while it may run. */
export const stallOf = (job: Job): Held | null => readHeld(job, STALL_FILE);

/** Holds the job until it changes or the user clicks Try again. */
export function markStalled(jid: string, reason: string): void {
  const held = writeHeld(jid, STALL_FILE, reason);
  audit("stall", jid, `${held.stage}: ${held.reason}`);
}

export const clearStall = (jid: string): void => rmSync(stallPath(jid), { force: true });
