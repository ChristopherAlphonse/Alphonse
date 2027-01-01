import type { Job } from "../state.ts";
import { readHeld, reasonLine, writeHeld } from "./stall.ts";

const REFUSAL_FILE = "refused.json";
const REFUSED = /^refused: (?<reason>[\s\S]+)/m;

/** The engine's own words in what a refused `job` command wrote to stderr, or "" when it crashed. */
export const refusalIn = (stderr: string): string =>
  REFUSED.exec(stderr)?.groups?.["reason"]?.trim() ?? "";

/** Keeps why the engine would not move the job on, for the next pass at this stage. Replaces the last one. */
export function saveRefusal(jid: string, refusal: string): void {
  if (refusal) {
    writeHeld(jid, REFUSAL_FILE, refusal);
  }
}

/**
 * Why this stage's last pass was held, or "" once the job has changed. It can quote a file an agent
 * wrote, so it comes back without the `"` and ` | ` that would let it pass for a part of the brief.
 */
export const refusalOf = (job: Job): string =>
  reasonLine(readHeld(job, REFUSAL_FILE)?.reason ?? "")
    .replaceAll('"', "'")
    .replace(/ \|(?= )/g, " /");
