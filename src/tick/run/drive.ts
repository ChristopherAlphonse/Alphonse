import { waitingOnHuman } from "../../job/logic/human.ts";
import { refusalIn, saveRefusal } from "../../job/logic/refusal.ts";
import { repairTier } from "../../job/logic/repair.ts";
import { jobSha, markStalled, stallOf } from "../../job/logic/stall.ts";
import { taskCounts } from "../../job/logic/tasks.ts";
import { watchBranches } from "../../job/repo/branch-watch.ts";
import { type PassAccess, areBranchesLocked } from "../../job/sandbox.ts";
import { lastRunText } from "../../job/runs.ts";
import { EXIT_TIMED_OUT } from "../../job/usage.ts";
import { TERMINAL, allJobs, audit, loadJob } from "../../job/state.ts";
import { type Harness, die } from "../core/env.ts";
import { accessOf } from "./agent.ts";
import { jobCommand, queueRows } from "./jobs.ts";
import { probeCli } from "./probe.ts";
import { runStagePass } from "./stage-pass.ts";
import { Interrupted } from "./timing.ts";

const STALL_LIMIT = 2;
const HELD_ERROR_CHARS = 160;
const STRAY_SHOWN = 3;

type Pass = { code: number; line: string; reason: string; isFinishedBuild: boolean };
type Announce = (line: string) => void;

/** What one round of {@link driveRows} did: its status line, and whether a job has a next stage to run now. */
export type Round = { status: string; hasProgress: boolean };

const plainFirstLine = (text: string): string =>
  text
    .split("\n")
    .map((line) => line.replace(/[*_`#>]/g, "").trim())
    .find(Boolean) ?? "";

function failureOf(code: number): string {
  if (code === EXIT_TIMED_OUT) {
    return "the agent timed out";
  }
  return code === 0 ? "" : `the agent exited with code ${code}`;
}

const agentReason = (id: string, code: number, refusal: string): string =>
  failureOf(code) || [plainFirstLine(lastRunText(id)), refusal].filter(Boolean).join(" | ");

/*
 * Leaves out the agent's closing message, which the next agent could take for an instruction, and a
 * job that waits on a person, whose refusal no agent can settle.
 */
function keepForNextPass(id: string, stage: string, code: number, stderr: string): void {
  const job = loadJob(id);
  const refusal = refusalIn(stderr);
  const isForAgent = refusal !== "" && job.stage === stage && !waitingOnHuman(job);
  if (!isForAgent) {
    return;
  }
  const failure = failureOf(code);
  saveRefusal(
    id,
    failure ? `${failure}, so its work may be unfinished; the refusal was: ${refusal}` : refusal,
  );
}

/*
 * Tests that fell through to the real repository once committed to it for a quarter of an hour
 * unseen, so a branch no job explains holds the job and ends the loop. Where the sandbox keeps the
 * pass away from every branch, something else made the change, and the job carries on.
 */
function stopOnStray(id: string, stray: string[], access: PassAccess, announce: Announce): void {
  if (!stray.length) {
    return;
  }
  const hidden = stray.length - STRAY_SHOWN;
  const shown = [...stray.slice(0, STRAY_SHOWN), ...(hidden > 0 ? [`and ${hidden} more`] : [])];
  const changes = shown.join("; ");
  if (areBranchesLocked(access)) {
    announce(
      `${id} carries on in its own worktree. Something else changed git meanwhile: ${changes}`,
    );
    audit("branches", id, `changed outside the job while it ran: ${changes}`);
    return;
  }
  const reason = `git changed outside this job while it ran: ${changes}`;
  markStalled(id, reason);
  die(
    `${reason}. The loop stopped. If you made the change yourself, click Try again on ${id} and start the loop again`,
  );
}

// Later rounds start with every box already ticked, so only round 1 shows the work was just done.
function isFinishedBuild(id: string, stage: string, code: number): boolean {
  const [ticked, total] = taskCounts(id);
  const allTicked = total > 0 && ticked === total;
  return stage === "build" && code === 0 && allTicked && loadJob(id).round <= 1;
}

function runGate(id: string, announce: Announce): Pass {
  announce(`started ${id} gate`);
  const strayBranches = watchBranches(id);
  const gate = jobCommand("gate", id);
  stopOnStray(id, strayBranches(), "none", announce);
  const reason = (gate.err || gate.out).trim();
  return { code: gate.code, line: `${id} gate ${gate.code}`, reason, isFinishedBuild: false };
}

async function runStage(
  harness: Harness,
  row: string[],
  signal: AbortSignal,
  announce: Announce,
): Promise<Pass> {
  const [, id = "", stage = "", hint = "", jobHint = ""] = row;
  const job = loadJob(id);
  const isReported = job.outcome?.stage === stage;
  const pass = { source: "stage", id, stage, hint, jobHint, tier: repairTier(job) };
  if (!isReported) {
    announce(`started ${id} ${stage}`);
  }
  const strayBranches = watchBranches(id);
  const code = isReported ? 0 : await runStagePass(harness, pass, signal);
  stopOnStray(id, strayBranches(), accessOf(stage), announce);
  const moved = jobCommand("advance", id, "auto");
  const refusal = moved.err.trim().slice(-HELD_ERROR_CHARS);
  const outcome = moved.code === 0 ? moved.out.trim() : `held (${refusal})`;
  if (moved.code !== 0) {
    keepForNextPass(id, stage, code, moved.err);
  }
  const ran = isReported ? "already reported" : `exit ${code}`;
  return {
    code,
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

/*
 * Compares stages, not job.json hashes: a pass can rewrite job.json forever without advancing,
 * while every stage change is bounded by the workflow and its round limit.
 */
function hasNextStage(id: string, stage: string, pass: Pass): boolean {
  const job = loadJob(id);
  const hasAdvanced = pass.code === 0 && job.stage !== stage;
  return hasAdvanced && !TERMINAL.has(job.stage) && !waitingOnHuman(job);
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
 * Runs each runnable job once. Calls `announce` with `started <job> <stage>` before each agent pass
 * and each gate. `hasProgress` is true only when a job advanced, without an error, to a stage that
 * can run now, so a caller may start the next round at once without spinning on a failure. A job
 * that stays unchanged for two passes, or that finished its build without reporting, is held with
 * its reason. `stalls` counts passes per job, so one stuck job never stops the others. `prepare`
 * runs first, and only when there is a job to run.
 *
 * @throws {Refused} when a branch no job explains changed during a pass.
 */
export async function driveRows(
  harness: Harness,
  stalls: Map<string, number>,
  signal: AbortSignal,
  announce: Announce,
  prepare?: () => void,
): Promise<Round> {
  const rows = queueRows().filter(([action]) => action === "run");
  if (!rows.length) {
    return { status: idleStatus(), hasProgress: false };
  }
  prepare?.();
  await probeCli(harness, signal);
  const done: string[] = [];
  let hasProgress = false;
  for (const row of rows) {
    if (signal.aborted) {
      throw new Interrupted();
    }
    const [, id = "", stage = ""] = row;
    const before = jobSha(id);
    const pass =
      stage === "gate" ? runGate(id, announce) : await runStage(harness, row, signal, announce);
    trackStall(id, before, pass, stalls);
    hasProgress ||= hasNextStage(id, stage, pass);
    done.push(pass.line);
  }
  jobCommand("cleanup");
  jobCommand("repeats", "--open");
  return { status: done.join("; "), hasProgress };
}
