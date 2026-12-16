import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from "node:child_process";
import { readFileSync } from "node:fs";

const WIN = process.platform === "win32";

export class ProcessGone extends Error {
  constructor(pid: number) {
    super(`no such process: ${pid}`);
    this.name = "ProcessGone";
  }
}

function assertSignalablePid(pid: number): void {
  if (!Number.isInteger(pid) || pid <= 1) {
    throw new RangeError(`not a pid to signal: ${pid}`);
  }
}

export function assertPosix(what: string): void {
  if (WIN) {
    throw new Error(`${what} is not supported on Windows in the TypeScript port`);
  }
}

const STAT_STARTTIME_FIELD = 22;
const STAT_FIRST_FIELD_AFTER_COMMAND = 3;
const STARTTIME_INDEX_AFTER_COMMAND = STAT_STARTTIME_FIELD - STAT_FIRST_FIELD_AFTER_COMMAND;
const COMMAND_END = ")";
const PS_TIMEOUT_MS = 5000;
const errCode = (error: unknown) =>
  error instanceof Error && "code" in error ? error.code : undefined;

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errCode(error) === "EPERM";
  }
}

function readStat(pid: number): string | null {
  try {
    return readFileSync(`/proc/${pid}/stat`, "utf8");
  } catch {
    return null;
  }
}

export function procStart(pid: number): number | string | null {
  assertPosix("procStart");
  if (!Number.isInteger(pid)) {
    return null;
  }
  const stat = readStat(pid);
  if (stat !== null) {
    const ticks = Number(
      stat
        .slice(stat.lastIndexOf(COMMAND_END) + COMMAND_END.length)
        .trim()
        .split(/\s+/)[STARTTIME_INDEX_AFTER_COMMAND],
    );
    if (Number.isInteger(ticks)) {
      return ticks;
    }
  }
  const result = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
    encoding: "utf8",
    timeout: PS_TIMEOUT_MS,
  });
  return result.error ? null : result.stdout.trim() || null;
}

export function alive(pid: number, start: number | string | null): boolean {
  return start !== null && procStart(pid) === start;
}

export type ProcRow = { ppid: number; pgid: number; command: string };

export function procTable(): Map<number, ProcRow> {
  assertPosix("procTable");
  const result = spawnSync("ps", ["-axo", "pid=,ppid=,pgid=,command="], { encoding: "utf8" });
  if (result.error) {
    throw result.error;
  }
  const out = result.stdout;
  const rows = new Map<number, ProcRow>();
  for (const line of out.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*(.*)$/.exec(line);
    if (match) {
      const [, pid = "", ppid = "", pgid = "", command = ""] = match;
      rows.set(Number(pid), {
        ppid: Number(ppid),
        pgid: Number(pgid),
        command,
      });
    }
  }
  return rows;
}

export function commandOf(pid: number): string {
  assertPosix("commandOf");
  const result = spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" });
  return result.error ? "" : result.stdout.trim();
}

function signal(target: number, sig: NodeJS.Signals): void {
  try {
    process.kill(target, sig);
  } catch (error) {
    if (errCode(error) === "ESRCH") {
      throw new ProcessGone(Math.abs(target));
    }
    throw error;
  }
}

export function terminate(pid: number): void {
  assertPosix("terminate");
  assertSignalablePid(pid);
  signal(pid, "SIGTERM");
}

export function killGroup(pid: number, hard = false): void {
  assertPosix("killGroup");
  assertSignalablePid(pid);
  signal(-pid, hard ? "SIGKILL" : "SIGTERM");
}

export function spawnDetached(
  argv: [string, ...string[]],
  options: SpawnOptions = {},
): ChildProcess {
  assertPosix("spawnDetached");
  const [cmd, ...args] = argv;
  return spawn(cmd, args, { ...options, detached: true });
}
