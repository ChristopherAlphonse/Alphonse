import { waitingOnHuman } from "../../job/logic/human.ts";
import { repairTier } from "../../job/logic/repair.ts";
import { jobSha, markStalled, stallOf } from "../../job/logic/stall.ts";
import { taskCounts } from "../../job/logic/tasks.ts";
import { lastRunText } from "../../job/runs.ts";
import { allJobs, loadJob } from "../../job/state.ts";
import { type Harness } from "../core/env.ts";
import { EXIT_TIMED_OUT } from "./agent.ts";
import { jobCommand, queueRows } from "./jobs.ts";
import { probeCli } from "./probe.ts";
import { runStagePass } from "./stage-pass.ts";
import { Interrupted } from "./timing.ts";

const STALL_LIMIT = 2;
const HELD_ERROR_CHARS = 160;

type Pass = { line: string; reason: string; isFinishedBuild: boolean };

const plainFirstLine = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.replace(/[*_`#>]/g, "").trim())
    .find(Boolean) ?? "";

function agentReason(id: string, code: number, refusal: string): string {
  if (code === EXIT_TIMED_OUT) {
    return "the agent timed out";
  }
  if (code !== 0) {
    return `the agent exited with code ${code}`;
  }
  return [plainFirstLine(lastRunText(id)), refusal].filter(Boolean).join(" | ");
}

// Later rounds start with every box already ticked, so only round 1 shows the work was just done.
function isFinishedBuild(id: string, stage: string, code: number): boolean {
  const [ticked, total] = taskCounts(id);
  const allTicked = total > 0 && ticked === total;
  return stage === "build" && code === 0 && allTicked && loadJob(id).round <= 1;
}

function runGate(id: string): Pass {
  const gate = jobCommand("gate", id);
  const reason = (gate.err || gate.out).trim();
  return { line: `${id} gate ${gate.code}`, reason, isFinishedBuild: false };
}

async function runStage(harness: Harness, row: string[], signal: AbortSignal): Promise<Pass> {
  const [, id = "", stage = "", hint = "", jobHint = ""] = row;
  const job = loadJob(id);
  const isReported = job.outcome?.stage === stage;
  const pass = { source: "stage", id, stage, hint, jobHint, tier: repairTier(job) };
  const code = isReported ? 0 : await runStagePass(harness, pass, signal);
  const moved = jobCommand("advance", id, "auto");
  const refusal = moved.err.trim().slice(-HELD_ERROR_CHARS);
  const outcome = moved.code === 0 ? moved.out.trim() : `held (${refusal})`;
  const ran = isReported ? "already reported" : `exit ${code}`;
  return {
    line: `${id} ${stage} ${ran}: ${outcome}`,
    reason: agentReason(id, code, refusal),
    isFinishedBuild: isFinishedBuild(id, stage, code),
  };
}

function trackStall(id: string, before: string, pass: Pass, stalls: Map<string, number>): void {
  const isMoving = jobSha(id) !== before || waitingOnHuman(loadJob(id));
  if (isMoving) {
    stalls.delete(id);
    return;
  }
  const passes = (stalls.get(id) ?? 0) + 1;
  if (passes < STALL_LIMIT && !pass.isFinishedBuild) {
    stalls.set(id, passes);
    return;
  }
  stalls.delete(id);
  markStalled(id, pass.reason);
}

function idleStatus(): string {
  const stalled = allJobs().flatMap((job) => {
    const stall = stallOf(job);
    return stall ? [`${job.id} ${stall.stage}: ${stall.reason}`] : [];
  });
  return stalled.length
    ? `stalled, click Try again on the board: ${stalled.join("; ")}`
    : "idle: nothing to run";
}

/**
 * Runs each runnable job once and returns one status line. A job that stays unchanged for two
 * passes, or that finished its build without reporting, is held with its reason. `stalls` counts
 * passes per job, so one stuck job never stops the others.
 */
export async function driveRows(
  harness: Harness,
  stalls: Map<string, number>,
  signal: AbortSignal,
): Promise<string> {
  const rows = queueRows().filter(([action]) => action === "run");
  if (!rows.length) {
    return idleStatus();
  }
  await probeCli(harness, signal);
  const done: string[] = [];
  for (const row of rows) {
    if (signal.aborted) {
      throw new Interrupted();
    }
    const [, id = "", stage = ""] = row;
    const before = jobSha(id);
    const pass = stage === "gate" ? runGate(id) : await runStage(harness, row, signal);
    trackStall(id, before, pass, stalls);
    done.push(pass.line);
  }
  jobCommand("cleanup");
  jobCommand("repeats", "--open");
  return done.join("; ");
}
