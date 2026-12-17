import { type Harness } from "../core/env.ts";
import { runAgent } from "./agent.ts";
import { jobCommand, jobsFingerprint, queueRows } from "./jobs.ts";
import { probeCli } from "./probe.ts";
import { stagePrompt } from "./prompt.ts";
import { Interrupted } from "./timing.ts";

const STALL_LIMIT = 2;
const HELD_ERROR_CHARS = 160;

export async function driveRows(
  harness: Harness,
  stalls: Map<string, number>,
  signal: AbortSignal,
): Promise<string> {
  const rows = queueRows().filter(([action]) => action === "run");
  if (!rows.length) {
    return "idle: nothing to run";
  }
  const ids = rows.map(([, jobId]) => jobId ?? "").join(", ");
  const before = jobsFingerprint();
  if ((stalls.get(before) ?? 0) >= STALL_LIMIT) {
    return `stalled: ${ids} made no progress in ${STALL_LIMIT} passes, look at the board`;
  }
  await probeCli(harness, signal);
  const done: string[] = [];
  for (const [, id = "", stage = "", hint = "", jobHint = ""] of rows) {
    if (signal.aborted) {
      throw new Interrupted();
    }
    if (stage === "gate") {
      done.push(`${id} gate ${jobCommand("gate", id).code}`);
      continue;
    }
    const code = await runAgent(
      harness,
      stagePrompt(id, stage, hint, jobHint),
      { source: "stage", job: id, stage },
      signal,
    );
    const moved = jobCommand("advance", id, "auto");
    const outcome =
      moved.code === 0 ? moved.out.trim() : `held (${moved.err.trim().slice(-HELD_ERROR_CHARS)})`;
    done.push(`${id} ${stage} exit ${code}: ${outcome}`);
  }
  jobCommand("cleanup");
  jobCommand("repeats", "--open");
  if (jobsFingerprint() === before) {
    stalls.set(before, (stalls.get(before) ?? 0) + 1);
  }
  return done.join("; ");
}
