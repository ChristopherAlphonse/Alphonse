import { constants, closeSync, fstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Job, REPAIR_FILE, baseOf, jobdir } from "../state.ts";
import { sourceAndTests } from "./changes.ts";
import { diffOf, splitChanged } from "./diff-text.ts";
import { normalize } from "./repeats.ts";

export const REPAIR_STAGE = "repair";
const RAISED_TIER = "mid";
const DIFF_CHARS = 24_000;
const FENCE = "~~~~~~~~";
const PATCH = ["--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/"];

/** One gate check that failed: its name, the reason, the log's tail and its first errors. */
export type Failure = { name: string; why: string; out: string; lesson: string[] };

/** The same text for the same failure, whatever paths, numbers and timings its log holds. */
export const failureSignature = (failures: Failure[]): string =>
  failures
    .map(({ name, lesson }) => [name, ...lesson.map(normalize)].join(" | "))
    .sort()
    .join("\n");

/**
 * Records a failed gate on the job. A failure an earlier round already had marks the next repair as
 * a repeat, which {@link repairTier} moves to a larger model.
 */
export function recordFailure(job: Job, failures: Failure[]): void {
  const signature = failureSignature(failures);
  const seen = job.failures ?? [];
  job.is_repeat_failure = seen.includes(signature);
  job.failures = [...new Set([...seen, signature])];
}

/** The model tier a pass must run at instead of its node's own, or undefined to keep that one. */
export const repairTier = (job: Job): string | undefined =>
  job.stage === REPAIR_STAGE && job.is_repeat_failure ? RAISED_TIER : undefined;

function readRegular(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    return fstatSync(fd).isFile() ? readFileSync(fd, "utf8") : "";
  } finally {
    closeSync(fd);
  }
}

function newFilePatch(cwd: string, path: string): string {
  try {
    const lines = readRegular(join(cwd, path)).replace(/\n$/, "").split("\n");
    return `new file ${path}\n${lines.map((line) => `+${line}`).join("\n")}\n`;
  } catch {
    return "";
  }
}

type Change = { shown: string; left: string[] };

/** The job's source and test changes, files the failure names first, until the size cap is reached. */
function changeSoFar(job: Job, cwd: string, failures: Failure[]): Change {
  const base = baseOf(job);
  const watched = new Set(sourceAndTests(job, cwd).flat());
  const { tracked, fresh } = splitChanged(cwd, base, () => true);
  const log = failures.map(({ out }) => out).join("\n");
  const isNamed = (path: string): boolean => log.includes(path);
  const paths = [...tracked, ...fresh].sort(
    (left, right) => Number(isNamed(right)) - Number(isNamed(left)),
  );
  const change: Change = { shown: "", left: [] };
  for (const path of paths) {
    let patch = "";
    if (watched.has(path)) {
      patch = tracked.includes(path) ? diffOf(cwd, base, [path], PATCH) : newFilePatch(cwd, path);
    }
    const fits = patch !== "" && change.shown.length + patch.length <= DIFF_CHARS;
    if (fits) {
      change.shown += patch;
    } else {
      change.left.push(path);
    }
  }
  return change;
}

const REPEATED =
  "This failure came back after an earlier fix, so that diagnosis was wrong. The change below already holds the fix that did not work: find a new cause.";

/** What a repair pass reads: only the failing checks, their logs and the job's change so far. */
export function repairBrief(job: Job, cwd: string, failures: Failure[]): string {
  const { shown, left } = changeSoFar(job, cwd, failures);
  const reasons = failures.map(({ why }) => why).join("; ");
  const checks = failures.map(
    ({ name, why, out }) => `### ${name}: ${why}\n\n${out ? `${FENCE}\n${out}\n${FENCE}\n` : ""}`,
  );
  return [
    `# What the gate found in round ${job.round}\n`,
    `**TL;DR:** ${reasons}. Fix the cause and report.\n`,
    ...(job.is_repeat_failure ? [`${REPEATED}\n`] : []),
    "## Failing checks\n",
    ...checks,
    "## The change so far\n",
    ...(shown ? [`${FENCE}diff\n${shown}${FENCE}\n`] : []),
    ...(left.length ? [`Changed but not shown: ${left.join(", ")}\n`] : []),
  ].join("\n");
}

export const repairPath = (job: Job): string =>
  join(jobdir(job.id), `round-${job.round - 1}`, REPAIR_FILE);
