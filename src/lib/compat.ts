// The OS calls the harness makes. POSIX only for now: Windows is not ported (see docs/typescript-port.md, Phase 2).
import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from "node:child_process";
import { readFileSync } from "node:fs";

export const WIN = process.platform === "win32";

export class ProcessGone extends Error {
  constructor(pid: number) {
    super(`no such process: ${pid}`);
    this.name = "ProcessGone";
  }
}

export function assertPosix(what: string): void {
  if (WIN) throw new Error(`${what} is not supported on Windows in the TypeScript port`);
}

const errCode = (e: unknown) => (e instanceof Error && "code" in e ? e.code : undefined);

/** True when the pid exists. Signal 0 checks without sending anything. EPERM means it exists, owned by someone else. */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return errCode(e) === "EPERM";
  }
}

/**
 * When a process started, or null if it is gone. Pairs with the pid so a reused pid is never mistaken for ours.
 * Clock ticks from /proc where it exists, else the `ps` start time (macOS has no /proc).
 */
export function procStart(pid: number): number | string | null {
  assertPosix("procStart");
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const ticks = Number(
      stat
        .slice(stat.lastIndexOf(")") + 1)
        .trim()
        .split(/\s+/)[19],
    );
    if (Number.isInteger(ticks)) return ticks;
  } catch {
    // no /proc, or the process is gone
  }
  if (!Number.isInteger(pid)) return null;
  const r = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
    encoding: "utf8",
    timeout: 5000,
  });
  return r.error ? null : r.stdout.trim() || null;
}

/** True only when this pid is still the same process the record saw. */
export function alive(pid: number, start: number | string | null): boolean {
  return start !== null && procStart(pid) === start;
}

export type ProcRow = { ppid: number; pgid: number; command: string };

/** Every process: pid to parent, group and command line. */
export function procTable(): Map<number, ProcRow> {
  assertPosix("procTable");
  const out = spawnSync("ps", ["-axo", "pid=,ppid=,pgid=,command="], { encoding: "utf8" }).stdout;
  const rows = new Map<number, ProcRow>();
  for (const line of out.split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*(.*)$/.exec(line);
    if (m) rows.set(Number(m[1]), { ppid: Number(m[2]), pgid: Number(m[3]), command: m[4] ?? "" });
  }
  return rows;
}

/** The command line of one process, or "". */
export function commandOf(pid: number): string {
  assertPosix("commandOf");
  return spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout;
}

function signal(target: number, sig: NodeJS.Signals): void {
  try {
    process.kill(target, sig);
  } catch (e) {
    if (errCode(e) === "ESRCH") throw new ProcessGone(Math.abs(target));
    throw e;
  }
}

/** Ask one process to stop. Throws ProcessGone when it is gone. */
export function terminate(pid: number): void {
  assertPosix("terminate");
  signal(Math.trunc(pid), "SIGTERM");
}

/** Stop a process group. Throws ProcessGone when it is gone. */
export function killGroup(pid: number, hard = false): void {
  assertPosix("killGroup");
  signal(-Math.trunc(pid), hard ? "SIGKILL" : "SIGTERM");
}

/** Start a child in its own session, so it outlives us and is not hit by our Ctrl-C. */
export function spawnDetached(
  argv: [string, ...string[]],
  options: SpawnOptions = {},
): ChildProcess {
  assertPosix("spawnDetached");
  const [cmd, ...args] = argv;
  return spawn(cmd, args, { ...options, detached: true });
}
