import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from "node:child_process";
import { readFileSync } from "node:fs";

export const WIN = process.platform === "win32";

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

const errCode = (e: unknown) => (e instanceof Error && "code" in e ? e.code : undefined);

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return errCode(e) === "EPERM";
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
        .slice(stat.lastIndexOf(")") + 1)
        .trim()
        .split(/\s+/)[19],
    );
    if (Number.isInteger(ticks)) {
      return ticks;
    }
  }
  const r = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
    encoding: "utf8",
    timeout: 5000,
  });
  return r.error ? null : r.stdout.trim() || null;
}

export function alive(pid: number, start: number | string | null): boolean {
  return start !== null && procStart(pid) === start;
}

export type ProcRow = { ppid: number; pgid: number; command: string };

export function procTable(): Map<number, ProcRow> {
  assertPosix("procTable");
  const r = spawnSync("ps", ["-axo", "pid=,ppid=,pgid=,command="], { encoding: "utf8" });
  if (r.error) {
    throw r.error;
  }
  const out = r.stdout;
  const rows = new Map<number, ProcRow>();
  for (const line of out.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*(.*)$/.exec(line);
    if (m) {
      rows.set(Number(m[1]), { ppid: Number(m[2]), pgid: Number(m[3]), command: m[4] ?? "" });
    }
  }
  return rows;
}

export function commandOf(pid: number): string {
  assertPosix("commandOf");
  const r = spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" });
  return r.error ? "" : r.stdout.trim();
}

function signal(target: number, sig: NodeJS.Signals): void {
  try {
    process.kill(target, sig);
  } catch (e) {
    if (errCode(e) === "ESRCH") {
      throw new ProcessGone(Math.abs(target));
    }
    throw e;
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
