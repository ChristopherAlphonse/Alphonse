import { closeSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { openPlain, replaceFile } from "../../lib/plain-file.ts";
import { closeRun, interruptRun, openRun, runFinalText, type RunLabel } from "../../job/runs.ts";
import { type PassAccess, sandboxCommand, stopSandbox } from "../../job/sandbox.ts";
import { withCallerEnv } from "../../job/sbx.ts";
import { EXIT_TIMED_OUT } from "../../job/usage.ts";
import { constants as osConstants } from "node:os";
import { join } from "node:path";
import { killGroup, procStart, promptRefusal, spawnDetached } from "../../lib/compat.ts";
import { formatJson, readJson } from "../../lib/json.ts";
import { flock } from "../../lib/lock.ts";
import { STAGE_VARIABLE } from "../../lib/stage-env.ts";
import { obj } from "../../lib/value.ts";
import { CONFIG, type Harness, ROOT, die } from "../core/env.ts";
import { stepLimit } from "../core/steps.ts";
import { mayCommit } from "../files/stages.ts";
import { applyCompaction, opencodePassConfig, passEnv } from "./compaction.ts";
import { withPassCache } from "./prompt-cache.ts";
import { type PassOptions, customStageCommand, isCustomArgv, stageArgv } from "./argv.ts";
import { STATE, log } from "./state.ts";
import { Interrupted, MS_PER_SECOND, sleep } from "./timing.ts";

const DEFAULT_PASS_TIMEOUT_SECONDS = 7200;
const STOP_GRACE_MS = 5000;
const UNKNOWN_SIGNAL = 1;

function passTimeout(): number {
  const cfg = existsSync(CONFIG) ? obj(readJson(CONFIG)) : {};
  const value = cfg["pass_timeout"] ?? DEFAULT_PASS_TIMEOUT_SECONDS;
  const isPositiveSeconds = typeof value === "number" && Number.isInteger(value) && value > 0;
  if (isPositiveSeconds) {
    return value;
  }
  return die(`${CONFIG}: \`pass_timeout\` must be a positive number of seconds`);
}

async function stopGroup(pid: number, exited: Promise<unknown>): Promise<void> {
  for (const [sig, grace] of [
    ["SIGTERM", STOP_GRACE_MS],
    ["SIGKILL", 0],
  ] as const) {
    try {
      killGroup(pid, sig);
    } catch {
      break; // gone, or macOS answering EPERM for a group that is only a zombie now
    }
    if (grace) {
      await Promise.race([exited, sleep(grace)]);
    }
  }
}

function exitCodeOf(code: number | null, sig: NodeJS.Signals | null): number {
  if (code !== null) {
    return code;
  }
  // eslint-disable-next-line typescript/no-unnecessary-condition -- signals has no entry for an unknown signal at runtime
  return -(sig ? (osConstants.signals[sig] ?? UNKNOWN_SIGNAL) : UNKNOWN_SIGNAL);
}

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

/**
 * What a pass runs as. `tier` names the model tier it runs at (`small`, `mid` or `large`), which
 * sets its compaction window on Claude; it does not choose the model, `agent` or `model` does.
 * Leave it out when the tier is unknown. A `stage_command` picks its own model, so it ignores `tier`.
 */
export type RunAs = Pick<PassOptions, "agent" | "model"> & { tier?: string };

/** What the sandbox lets a stage do to branches and the forge. */
export const accessOf = (stage: string): PassAccess => (mayCommit(stage) ? "commit" : "none");

export async function runAgent(
  harness: Harness,
  prompt: string,
  label: Omit<RunLabel, "harness">,
  signal?: AbortSignal,
  { tier, ...runAs }: RunAs = {},
): Promise<number> {
  const stage = label.stage ?? "";
  const options = { ...runAs, steps: stepLimit(stage) };
  const custom = customStageCommand();
  const cliArgv = stageArgv(custom, harness, prompt, options);
  const [cli = ""] = cliArgv;
  const refusal = promptRefusal(cli);
  if (refusal) {
    die(refusal);
  }
  const limit = passTimeout() * MS_PER_SECOND;
  log(harness, "start");
  const { applied, note } = applyCompaction(harness, isCustomArgv(custom) ? undefined : tier);
  log(harness, note);
  const inherited = withPassCache(harness, process.env);
  const configured = passEnv(inherited, applied, opencodePassConfig(harness, stage, runAs.agent));
  const env = withCallerEnv(configured, { [STAGE_VARIABLE]: stage || label.source });
  const command = sandboxCommand(harness, cliArgv, env, label.job, accessOf(stage));
  const [program = "", ...programArgs] = command.argv;
  const dir = join(STATE, "run");
  mkdirSync(dir, { recursive: true });
  const rec = join(dir, `${process.pid}.json`);
  const block = join(dir, `auth-${harness}.block`);
  if (existsSync(block)) {
    die(`${harness} refused its login earlier. Sign in yourself, then run: rm ${block}`);
  }
  // One agent at a time per project; the board's chat takes the same slot. flock dies with its holder, so it cannot go stale.
  const lockPath = join(dir, "agent.lock");
  const slot = openPlain(lockPath, "replace");
  flock(slot, lockPath);
  const runPath = openRun({ ...label, harness }, process.pid);
  const runOut = openPlain(runPath, "append");
  try {
    stopSandbox(command);
    // Its own process group, so a timeout also stops every agent the pass started.
    const child = spawnDetached([program, ...programArgs], {
      cwd: ROOT,
      stdio: ["inherit", runOut, "inherit"],
      env: command.env,
    });
    const pid = child.pid ?? die(`${program} did not start`);
    const exited = new Promise<number>((resolve) => {
      child.on("exit", (code, sig) => resolve(exitCodeOf(code, sig)));
    });
    // `job cleanup` reads this to stop an agent group whose tick died. Removed on any exit from this pass.
    replaceFile(
      rec,
      formatJson({
        tick: process.pid,
        tick_start: procStart(process.pid),
        pgid: pid,
        start: procStart(pid),
        harness,
      }),
    );
    try {
      const result = await waitForExit(pid, exited, limit, signal).catch((error: unknown) => {
        interruptRun(runPath);
        throw error;
      });
      log(harness, `exit ${result}`);
      closeRun(runPath, result);
      process.stdout.write(`${runFinalText(runPath)}\n`);
      return result;
    } finally {
      stopSandbox(command);
      rmSync(rec, { force: true });
    }
  } finally {
    closeSync(runOut);
    closeSync(slot);
  }
}
