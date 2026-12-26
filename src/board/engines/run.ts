import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { appendToFile, openPlain, replaceFile } from "../../lib/plain-file.ts";
import { join } from "node:path";
import { killGroup, procStart } from "../../lib/compat.ts";
import { formatJson } from "../../lib/json.ts";
import { LockBusy, flock } from "../../lib/lock.ts";
import { closeRun, openRun, type RunLabel } from "../../job/runs.ts";
import { sandboxEngineCommand, stopSandbox } from "../../job/sandbox.ts";
import { ROOT, STATE, audit, now } from "../../job/state.ts";
import type { Done } from "./types.ts";

const MS_PER_SECOND = 1000;
const ASK_TIMEOUT = 300_000;
const UNKNOWN_EXIT = -1;
const AUTH_FAILURE =
  /not logged in|\/login|log ?in again|sign in again|authentication (failed|error|required)|unauthori[sz]ed|invalid api key|\b401\b|token.{0,20}expired|session expired/i;

export class Busy extends Error {}
export class AuthBlocked extends Error {}

type Env = Record<string, string | undefined>;

function waitForExit(child: ReturnType<typeof spawn>, pid: number): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => {
      try {
        killGroup(pid, "SIGKILL");
      } catch (killError) {
        console.log("engines: cannot kill agent group", killError);
      }
      reject(new Error(`timed out after ${ASK_TIMEOUT / MS_PER_SECOND}s`));
    }, ASK_TIMEOUT);
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolve(exitCode ?? UNKNOWN_EXIT);
    });
  });
}

interface ChildSpec {
  label: RunLabel;
  args: string[];
  stdin: string | null;
  env: Env;
  run: string;
  block: string;
}

async function runChild({ label, args, stdin, env, run, block }: ChildSpec): Promise<Done> {
  const engine = label.harness;
  const command = sandboxEngineCommand(engine, args, env, label.job);
  const [exe = "", ...rest] = command.argv;
  const child = spawn(exe, rest, {
    cwd: ROOT,
    env: command.env,
    detached: true,
    stdio: [stdin === null ? "ignore" : "pipe", "pipe", "pipe"],
  });
  const pid = child.pid ?? 0;
  const rec = join(run, `${process.pid}-${pid}.json`);
  const runPath = openRun(label, pid);
  replaceFile(
    rec,
    formatJson({
      tick: process.pid,
      tick_start: procStart(process.pid),
      pgid: pid,
      start: procStart(pid),
      harness: engine,
    }),
  );
  try {
    let out = "";
    let err = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      appendToFile(runPath, chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => (err += chunk.toString()));
    if (stdin !== null) {
      // An agent that exits before reading its prompt closes the pipe; without a handler that EPIPE kills the board.
      child.stdin?.on("error", (error) =>
        console.log(`${engine} closed its stdin early: ${error.message}`),
      );
      child.stdin?.end(stdin);
    }
    const code = await waitForExit(child, pid).catch((error: unknown) => {
      closeRun(runPath, UNKNOWN_EXIT);
      throw error;
    });
    closeRun(runPath, code);
    audit("agent", "", `${engine} pgid ${pid} exit ${code}`);
    const loginRefused = code && AUTH_FAILURE.test(`${out}\n${err}`);
    if (loginRefused) {
      replaceFile(block, `${engine} refused its login on ${now()}\n`);
    }
    return { code, out, err };
  } finally {
    stopSandbox(command);
    rmSync(rec, { force: true });
  }
}

export async function runAgent(
  label: RunLabel,
  args: string[],
  stdin: string | null,
  env: Env,
): Promise<Done> {
  const engine = label.harness;
  const run = join(STATE, "run");
  mkdirSync(run, { recursive: true });
  const block = join(run, `auth-${engine}.block`);
  if (existsSync(block)) {
    throw new AuthBlocked(block);
  }
  const lockPath = join(run, "agent.lock");
  const slot = openPlain(lockPath, "replace");
  try {
    try {
      flock(slot, lockPath, "fail-if-busy");
    } catch (error) {
      throw error instanceof LockBusy ? new Busy() : error;
    }
    return await runChild({ label, args, stdin, env, run, block });
  } finally {
    closeSync(slot);
  }
}
