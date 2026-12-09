import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { constants as osConstants } from "node:os";
import { join } from "node:path";
import { exitWhenOrphaned, registerOwner } from "../job/owners.ts";
import { commandOf, killGroup, procStart, spawnDetached, terminate } from "../lib/compat.ts";
import { EXIT } from "../lib/errors.ts";
import { pyDumps, readJson } from "../lib/json.ts";
import { LockBusy, flock } from "../lib/lock.ts";
import { compactSetting } from "../board/engines.ts";
import { STAGE_RULES, stageRules } from "../job/pipeline.ts";
import { audit } from "../lib/time.ts";
import { obj } from "../lib/value.ts";
import { CONFIG, type Harness, POLICY_DIR, ROOT, SKILL, TICK, die } from "./env.ts";
import { policyGaps } from "./gaps.ts";
import { cmdCheck, cmdInstall } from "./install.ts";
import { type RunContext, startRun } from "./runlog.ts";

const DEFAULT_PASS_TIMEOUT_SECONDS = 7200;
const STOP_GRACE_MS = 5000;
const MS_PER_SECOND = 1000;
const EXIT_TIMED_OUT = 124;
const QUEUE_ERROR_CHARS = 200;
const HELD_ERROR_CHARS = 160;
const MAX_PID_WAITS = 100;
const PID_POLL_MS = 100;

const COMMANDS: Record<Harness, (prompt: string) => string[]> = {
  claude: (prompt) => ["claude", "-p", "--output-format", "json", prompt],
  opencode: (prompt) => ["opencode", "run", prompt],
  kiro: (prompt) => ["kiro-cli", "chat", "--v3", "--no-interactive", "--agent", "alphonse", prompt],
};

/**
 * How each CLI is told to compact at `compact_at` percent. null: the CLI has no threshold setting
 * (kiro-cli documents none; opencode's `compaction` block takes tokens, not a percentage), so it keeps its own.
 */
const COMPACT_ENV: Record<Harness, ((pct: number) => Record<string, string>) | null> = {
  claude: (pct) => ({ CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: String(pct) }),
  opencode: null,
  kiro: null,
};

/**
 * The command that runs one stage agent. `stage_command` in config.json, an argv with `{prompt}`
 * where the brief goes, runs any CLI; without it the harness's built-in command runs.
 */
export function stageArgv(custom: unknown, harness: Harness, prompt: string): string[] {
  if (Array.isArray(custom) && custom.length && custom.every((arg) => typeof arg === "string")) {
    return custom.map((arg) => arg.replaceAll("{prompt}", prompt));
  }
  return COMMANDS[harness](prompt);
}

function customStageCommand(): unknown {
  return existsSync(CONFIG) ? obj(readJson(CONFIG))["stage_command"] : undefined;
}

/**
 * The brief for one stage. The runner, not the agent, moves the job afterwards.
 * Fixed text first, then the stage, then the job: a provider's prompt cache can reuse the shared start.
 */
export function stagePrompt(id: string, stage: string, hint: string): string {
  return [
    "Write the stage's files in the job folder with the STATUS line first.",
    "Do not move the job, approve it, or use the board: the runner moves it after you finish.",
    STAGE_RULES,
    `Stage ${stage}: ${hint}`,
    stageRules(stage),
    `Alphonse job ${id}.`,
  ]
    .filter(Boolean)
    .join(" ");
}
const STALL_LIMIT = 2;
const JOB = join(POLICY_DIR, "bin", "job.ts");
const STATE = join(ROOT, ".planning", SKILL);
const jobEnv = { ...process.env, ALPHONSE_ROOT: ROOT, ALPHONSE_NO_WATCH: "1" };

export class Interrupted extends Error {}

const log = (harness: string, detail: string) =>
  audit(STATE, "tick", "tick", "", `${harness}: ${detail}`);

function passTimeout(): number {
  const cfg = existsSync(CONFIG) ? obj(readJson(CONFIG)) : {};
  const value = cfg["pass_timeout"] ?? DEFAULT_PASS_TIMEOUT_SECONDS;
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }
  return die(`${CONFIG}: \`pass_timeout\` must be a positive number of seconds`);
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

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

export async function runAgent(
  harness: Harness,
  prompt: string,
  signal?: AbortSignal,
  ctx: RunContext = { job: "-", stage: "-" },
): Promise<number> {
  const argv = stageArgv(customStageCommand(), harness, prompt);
  if (!Bun.which(argv[0] ?? "")) {
    die(`${argv[0]} is not on PATH`);
  }
  const limit = passTimeout() * MS_PER_SECOND;
  log(harness, "start");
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
  try {
    // Its own process group, so a timeout also stops every agent the pass started.
    const record = startRun(harness, argv, prompt, ctx);
    const child = spawnDetached([argv[0] ?? "", ...argv.slice(1)], {
      cwd: ROOT,
      stdio: ["inherit", "pipe", "pipe"],
      env: { ...process.env, ALPHONSE_ROOT: ROOT, ...compactEnv },
    });
    const pid = child.pid ?? die(`${argv[0]} did not start`);
    child.stdout?.on("data", (chunk: Buffer) => {
      process.stdout.write(chunk);
      record.write(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      process.stderr.write(chunk);
      record.write(chunk, false);
    });
    const exited = new Promise<number>((resolve) => {
      child.on("exit", (code, sig) => {
        // eslint-disable-next-line typescript/no-unnecessary-condition -- a signalled child reports null at runtime
        resolve(code ?? -(sig ? (osConstants.signals[sig] ?? 1) : 1));
      });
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
        record.finish(code);
        throw new Interrupted();
      }
      const result = flags.timedOut ? EXIT_TIMED_OUT : code;
      log(harness, `exit ${result}`);
      record.finish(result);
      return result;
    } finally {
      rmSync(rec, { force: true });
    }
  } finally {
    closeSync(slot);
  }
}

export async function cmdRun(harness: Harness, dry: boolean): Promise<void> {
  cmdCheck(harness, true);
  if (dry) {
    process.stdout.write(`${pyDumps(stageArgv(customStageCommand(), harness, "<brief>"))}\n`);
    return;
  }
  const ctl = new AbortController();
  process.once("SIGINT", () => ctl.abort());
  try {
    const stalls = new Map<string, number>();
    console.log(await driveRows(harness, stalls, ctl.signal));
  } catch (error) {
    if (error instanceof Interrupted) {
      process.exit(EXIT.interrupted);
    }
    throw error;
  }
}

function jobCommand(...args: string[]): { code: number; out: string; err: string } {
  const result = Bun.spawnSync([process.execPath, JOB, ...args], { cwd: ROOT, env: jobEnv });
  return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() };
}

function queueRows(): string[][] {
  const result = jobCommand("queue");
  if (result.code) {
    die(`job queue failed: ${result.err.trim().slice(-QUEUE_ERROR_CHARS)}`);
  }
  return result.out
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => line.split("\t"));
}

function jobsFingerprint(): string {
  const hash = createHash("sha256");
  const jobs = join(ROOT, ".planning", "alphonse", "jobs");
  for (const dir of existsSync(jobs) ? readdirSync(jobs).sort() : []) {
    const jobFile = join(jobs, dir, "job.json");
    if (existsSync(jobFile)) {
      hash.update(readFileSync(jobFile));
    }
  }
  return hash.digest("hex");
}

/**
 * One look at the queue. Each `run` row gets its stage agent, one at a time, then the engine moves
 * the job (`advance auto`). A gate row runs `job gate`, which moves the job itself. Returns a one-line status.
 */
async function driveRows(
  harness: Harness,
  stalls: Map<string, number>,
  signal: AbortSignal,
): Promise<string> {
  const rows = queueRows().filter((row) => row[0] === "run");
  if (!rows.length) {
    return "idle: nothing to run";
  }
  const ids = rows.map((row) => row[1] ?? "").join(", ");
  const before = jobsFingerprint();
  if ((stalls.get(before) ?? 0) >= STALL_LIMIT) {
    return `stalled: ${ids} made no progress in ${STALL_LIMIT} passes, look at the board`;
  }
  const done: string[] = [];
  for (const [, id = "", stage = "", hint = ""] of rows) {
    if (signal.aborted) {
      throw new Interrupted();
    }
    if (stage === "gate") {
      done.push(`${id} gate ${jobCommand("gate", id).code}`);
      continue;
    }
    const code = await runAgent(harness, stagePrompt(id, stage, hint), signal, { job: id, stage });
    const moved = jobCommand("advance", id, "auto");
    const outcome =
      moved.code === 0 ? moved.out.trim() : `held (${moved.err.trim().slice(-HELD_ERROR_CHARS)})`;
    done.push(`${id} ${stage} exit ${code}: ${outcome}`);
  }
  jobCommand("cleanup");
  if (jobsFingerprint() === before) {
    stalls.set(before, (stalls.get(before) ?? 0) + 1);
  }
  return done.join("; ");
}

function alertUnmanaged(seen: Set<string>): Set<string> {
  const now = new Set(
    jobCommand("procs")
      .out.split("\n")
      .filter((line) => line.startsWith("UNMANAGED"))
      .map((line) => line.split(/\s+/)[2] ?? ""),
  );
  const fresh = [...now].filter((pid) => !seen.has(pid)).sort();
  if (fresh.length) {
    console.log(
      `alert: unmanaged agent process(es) ${fresh.join(", ")}. Run \`job procs\` to see them.`,
    );
  }
  return now;
}

const clock = () => new Date().toLocaleTimeString("en-GB");

export async function cmdLoop(harness: Harness, seconds: number, once: boolean): Promise<void> {
  if (policyGaps(harness).length) {
    cmdInstall(harness); // the policy files follow the skill's code, so the loop brings them up to date itself
  }
  cmdCheck(harness, true);
  const state = join(ROOT, ".planning", "alphonse");
  mkdirSync(state, { recursive: true });
  const lockPath = join(state, "tick-loop.lock");
  const lock = openSync(lockPath, "w"); // held open for the lock
  try {
    flock(lock, lockPath, true);
  } catch (error) {
    if (error instanceof LockBusy) {
      die("another tick loop is already running for this project");
    }
    throw error;
  }
  writeFileSync(
    join(state, "tick-loop.pid"),
    pyDumps({ pid: process.pid, start: procStart(process.pid) }),
  );
  registerOwner(ROOT);
  // The owner watcher and `kill` use SIGTERM, and it takes the same Ctrl-C path.
  const ctl = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => ctl.abort());
  }
  void exitWhenOrphaned(ROOT, () => terminate(process.pid));
  const stalls = new Map<string, number>();
  let last: string | null = null;
  let seen = new Set<string>();
  try {
    while (!ctl.signal.aborted) {
      seen = alertUnmanaged(seen);
      const status = await driveRows(harness, stalls, ctl.signal);
      if (status !== last) {
        console.log(`${clock()} ${status}`);
        last = status;
      }
      if (once) {
        return;
      }
      await sleep(seconds * MS_PER_SECOND, ctl.signal);
    }
  } catch (error) {
    if (!(error instanceof Interrupted)) {
      throw error;
    }
  }
}

export async function cmdStop(): Promise<void> {
  let pid: number;
  let start: unknown;
  try {
    const info = obj(JSON.parse(readFileSync(join(STATE, "tick-loop.pid"), "utf8")));
    pid = Number(info["pid"]);
    start = info["start"];
    if (!Number.isInteger(pid)) {
      throw new TypeError("pid");
    }
  } catch {
    console.log("no loop running");
    return;
  }
  const command = commandOf(pid);
  if (
    start === null ||
    start === undefined ||
    procStart(pid) !== start ||
    !command.includes(TICK) ||
    !command.includes("loop")
  ) {
    console.log("no loop running");
    return;
  }
  terminate(pid);
  for (let attempt = 0; attempt < MAX_PID_WAITS && procStart(pid) === start; attempt++) {
    await sleep(PID_POLL_MS);
  }
  console.log(`stopped loop ${pid}`);
}
