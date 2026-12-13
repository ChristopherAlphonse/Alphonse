import { closeSync, existsSync, mkdirSync, openSync, rmSync, writeFileSync } from "node:fs";
import { closeRun, openRun, runFinalText, type RunLabel } from "../../job/runs.ts";
import { constants as osConstants } from "node:os";
import { join } from "node:path";
import { compactSetting } from "../../board/engines/compact.ts";
import { killGroup, procStart, spawnDetached } from "../../lib/compat.ts";
import { pyDumps, readJson } from "../../lib/json.ts";
import { flock } from "../../lib/lock.ts";
import { obj } from "../../lib/value.ts";
import { CONFIG, type Harness, ROOT, die } from "../core/env.ts";
import { customStageCommand, stageArgv } from "./argv.ts";
import { STATE, log } from "./state.ts";
import { Interrupted, MS_PER_SECOND, sleep } from "./timing.ts";

const DEFAULT_PASS_TIMEOUT_SECONDS = 7200;
const STOP_GRACE_MS = 5000;
const EXIT_TIMED_OUT = 124;
const UNKNOWN_SIGNAL = 1;

/**
 * How each CLI is told to compact at `compact_at` percent. null: the CLI has no threshold setting
 * (kiro-cli documents none; opencode's `compaction` block takes tokens, not a percentage), so it keeps its own.
 */
const COMPACT_ENV: Record<Harness, ((pct: number) => Record<string, string>) | null> = {
  claude: (pct) => ({ CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: String(pct) }),
  opencode: null,
  kiro: null,
};

function passTimeout(): number {
  const cfg = existsSync(CONFIG) ? obj(readJson(CONFIG)) : {};
  const value = cfg["pass_timeout"] ?? DEFAULT_PASS_TIMEOUT_SECONDS;
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  return die(`${CONFIG}: \`pass_timeout\` must be a positive number of seconds`);
}

async function stopGroup(pid: number, exited: Promise<unknown>): Promise<void> {
  for (const [hard, grace] of [
    [false, STOP_GRACE_MS],
    [true, 0],
  ] as const) {
    try {
      killGroup(pid, hard);
    } catch {
      break; // gone, or macOS answering EPERM for a group that is only a zombie now
    }
    if (grace) {
      await Promise.race([exited, sleep(grace)]);
    }
  }
}

/** Exit code of a child; a signalled child has no code, so it reports the negated signal number. */
function exitCodeOf(code: number | null, sig: NodeJS.Signals | null): number {
  if (code !== null) {
    return code;
  }
  // eslint-disable-next-line typescript/no-unnecessary-condition -- signals has no entry for an unknown signal at runtime
  return -(sig ? (osConstants.signals[sig] ?? UNKNOWN_SIGNAL) : UNKNOWN_SIGNAL);
}

/** Applies `compact_at` through the CLI's own setting when it has one, and logs what was done. */
function compactEnvFor(harness: Harness): Record<string, string> | undefined {
  const { auto_compact: compactOn, compact_at: compactAt } = compactSetting();
  const compactEnv = compactOn ? COMPACT_ENV[harness]?.(compactAt) : undefined;
  const applied = Object.entries(compactEnv ?? {}).map(([key, value]) => `${key}=${value}`);
  let note = "auto-compact on: no compaction setting known for this CLI";
  if (!compactOn) {
    note = "auto-compact off: no compaction setting applied";
  } else if (applied.length) {
    note = `auto-compact on: ${applied.join(" ")}`;
  }
  log(harness, note);
  return compactEnv;
}

/** Waits for the child; a timeout or an abort stops its whole process group. */
async function waitForExit(
  pid: number,
  exited: Promise<number>,
  limit: number,
  signal?: AbortSignal,
): Promise<number> {
  const flags = { timedOut: false, interrupted: false };
  const stop = () => stopGroup(pid, exited);
  const timer = setTimeout(() => {
    flags.timedOut = true;
    void stop();
  }, limit);
  const onAbort = () => {
    flags.interrupted = true;
    void stop();
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) {
    onAbort();
  }
  const code = await exited;
  clearTimeout(timer);
  signal?.removeEventListener("abort", onAbort);
  if (flags.interrupted) {
    throw new Interrupted();
  }
  return flags.timedOut ? EXIT_TIMED_OUT : code;
}

export async function runAgent(
  harness: Harness,
  prompt: string,
  label: Omit<RunLabel, "harness">,
  signal?: AbortSignal,
): Promise<number> {
  const argv = stageArgv(customStageCommand(), harness, prompt);
  const [program = "", ...programArgs] = argv;
  if (!Bun.which(program)) {
    die(`${program} is not on PATH`);
  }
  const limit = passTimeout() * MS_PER_SECOND;
  log(harness, "start");
  const compactEnv = compactEnvFor(harness);
  const dir = join(STATE, "run");
  mkdirSync(dir, { recursive: true });
  const rec = join(dir, `${process.pid}.json`);
  const block = join(dir, `auth-${harness}.block`);
  if (existsSync(block)) {
    die(`${harness} refused its login earlier. Sign in yourself, then run: rm ${block}`);
  }
  // One agent at a time per project; the board's chat takes the same slot. flock dies with its holder, so it cannot go stale.
  const lockPath = join(dir, "agent.lock");
  const slot = openSync(lockPath, "w");
  flock(slot, lockPath);
  // The CLI's event stream goes to the board's Runs view; its final answer still goes to stdout.
  const runPath = openRun({ ...label, harness }, process.pid);
  const runOut = openSync(runPath, "a");
  try {
    // Its own process group, so a timeout also stops every agent the pass started.
    const child = spawnDetached([program, ...programArgs], {
      cwd: ROOT,
      stdio: ["inherit", runOut, "inherit"],
      env: { ...process.env, ...compactEnv },
    });
    const pid = child.pid ?? die(`${program} did not start`);
    const exited = new Promise<number>((resolve) => {
      child.on("exit", (code, sig) => resolve(exitCodeOf(code, sig)));
    });
    // `job cleanup` reads this to stop an agent group whose tick died. Removed on any exit from this pass.
    writeFileSync(
      rec,
      pyDumps({
        tick: process.pid,
        tick_start: procStart(process.pid),
        pgid: pid,
        start: procStart(pid),
        harness,
      }),
    );
    try {
      const result = await waitForExit(pid, exited, limit, signal);
      log(harness, `exit ${result}`);
      closeRun(runPath, result);
      process.stdout.write(`${runFinalText(runPath)}\n`);
      return result;
    } finally {
      rmSync(rec, { force: true });
    }
  } finally {
    closeSync(runOut);
    closeSync(slot);
  }
}
