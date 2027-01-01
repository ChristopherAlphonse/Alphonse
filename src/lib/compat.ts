import { dlopen, FFIType } from "bun:ffi";
import { spawn, spawnSync, type ChildProcess, type SpawnOptions } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { arr, obj, txt } from "./value.ts";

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

const STAT_STATE_FIELD = 3;
const STAT_STARTTIME_FIELD = 22;
const STAT_FIRST_FIELD_AFTER_COMMAND = 3;
const STATE_INDEX_AFTER_COMMAND = STAT_STATE_FIELD - STAT_FIRST_FIELD_AFTER_COMMAND;
const STARTTIME_INDEX_AFTER_COMMAND = STAT_STARTTIME_FIELD - STAT_FIRST_FIELD_AFTER_COMMAND;
const COMMAND_END = ")";
const ZOMBIE_STATE = "Z";
const PS_TIMEOUT_MS = 5000;
const POWERSHELL_TIMEOUT_MS = 15_000;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x10_00;
const STILL_ACTIVE = 259;
const NOT_INHERITED = 0;
const TASKKILL_NOT_FOUND = 128;
const errCode = (error: unknown) =>
  error instanceof Error && "code" in error ? error.code : undefined;

const loadKernel32 = () =>
  dlopen("kernel32.dll", {
    OpenProcess: { args: [FFIType.u32, FFIType.i32, FFIType.u32], returns: FFIType.ptr },
    GetProcessTimes: {
      args: [FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr, FFIType.ptr],
      returns: FFIType.i32,
    },
    GetExitCodeProcess: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
    CloseHandle: { args: [FFIType.ptr], returns: FFIType.i32 },
  }).symbols;
let kernel32: ReturnType<typeof loadKernel32> | undefined;

// FILETIME exceeds Number's exact range, hence a string. An exited process still opens while
// any handle to it lives, so only STILL_ACTIVE counts as running.
function windowsProcStart(pid: number): string | null {
  kernel32 ??= loadKernel32();
  const handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, NOT_INHERITED, pid);
  if (!handle) {
    return null;
  }
  try {
    const exitCode = new Uint32Array(1);
    const isRunning =
      kernel32.GetExitCodeProcess(handle, exitCode) !== 0 && exitCode[0] === STILL_ACTIVE;
    const creation = new BigUint64Array(1);
    const unused = new BigUint64Array(1);
    const hasTimes =
      isRunning && kernel32.GetProcessTimes(handle, creation, unused, unused, unused) !== 0;
    return hasTimes ? String(creation[0]) : null;
  } finally {
    kernel32.CloseHandle(handle);
  }
}

/** On Windows, which has no process groups, `pgid` is the pid itself. */
export type ProcRow = { ppid: number; pgid: number; command: string };

function windowsProcesses(filter = ""): Map<number, ProcRow> {
  const query = `Get-CimInstance Win32_Process${filter ? ` -Filter '${filter}'` : ""}`;
  const script = `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ConvertTo-Json -Compress -InputObject @(${query} | Select-Object ProcessId, ParentProcessId, CommandLine)`;
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", script],
    { encoding: "utf8", timeout: POWERSHELL_TIMEOUT_MS, windowsHide: true },
  );
  if (result.error) {
    throw result.error;
  }
  const rows = new Map<number, ProcRow>();
  for (const row of arr(JSON.parse(result.stdout.trim() || "[]"))) {
    const proc = obj(row);
    const pid = Number(proc["ProcessId"]);
    rows.set(pid, {
      ppid: Number(proc["ParentProcessId"]),
      pgid: pid,
      command: txt(proc["CommandLine"]),
    });
  }
  return rows;
}

function readStat(pid: number): string | null {
  try {
    return readFileSync(`/proc/${pid}/stat`, "utf8");
  } catch {
    return null;
  }
}

function fieldsAfterCommand(stat: string): string[] {
  return stat
    .slice(stat.lastIndexOf(COMMAND_END) + COMMAND_END.length)
    .trim()
    .split(/\s+/);
}

function isZombie(pid: number): boolean {
  const stat = readStat(pid);
  if (stat !== null) {
    return fieldsAfterCommand(stat)[STATE_INDEX_AFTER_COMMAND] === ZOMBIE_STATE;
  }
  if (WIN) {
    return false;
  }
  const result = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], {
    encoding: "utf8",
    timeout: PS_TIMEOUT_MS,
  });
  return !result.error && result.stdout.trim().startsWith(ZOMBIE_STATE);
}

export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
  } catch (error) {
    return errCode(error) === "EPERM";
  }
  return !isZombie(pid);
}

export function procStart(pid: number): number | string | null {
  if (!Number.isInteger(pid)) {
    return null;
  }
  if (WIN) {
    return pid > 0 ? windowsProcStart(pid) : null;
  }
  const stat = readStat(pid);
  if (stat !== null) {
    const ticks = Number(fieldsAfterCommand(stat)[STARTTIME_INDEX_AFTER_COMMAND]);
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
  return start !== null && procStart(pid) === start && !isZombie(pid);
}

/** Takes about a second on Windows, so keep it off polling paths. */
export function procTable(): Map<number, ProcRow> {
  if (WIN) {
    return windowsProcesses();
  }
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
  if (WIN) {
    const isQueryablePid = Number.isInteger(pid) && pid > 0;
    return isQueryablePid ? (windowsProcesses(`ProcessId=${pid}`).get(pid)?.command ?? "") : "";
  }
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

/** On Windows the process ends at once, with no chance to clean up. */
export function terminate(pid: number): void {
  assertSignalablePid(pid);
  signal(pid, "SIGTERM");
}

/** `SIGTERM` asks the group to exit; `SIGKILL` ends it without letting it clean up. */
export type StopSignal = "SIGTERM" | "SIGKILL";

// Console processes ignore taskkill without /F, so even SIGTERM has to force.
function killWindowsTree(pid: number): void {
  const result = spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.status === TASKKILL_NOT_FOUND) {
    throw new ProcessGone(pid);
  }
  if (result.error || result.status !== 0) {
    throw result.error ?? new Error(`taskkill ${pid}: ${result.stderr.trim()}`);
  }
}

/**
 * On Windows, which has no groups, it force-stops `pid` and its descendants whatever `sig` says.
 *
 * @throws ProcessGone when nothing is left to stop.
 */
export function killGroup(pid: number, sig: StopSignal = "SIGTERM"): void {
  assertSignalablePid(pid);
  if (WIN) {
    killWindowsTree(pid);
    return;
  }
  signal(-pid, sig);
}

const BATCH_FILE = /\.(cmd|bat)$/i;

/**
 * Why `program` cannot be handed a prompt, or null when it can. On Windows, Bun refuses to pass
 * a `.cmd` or `.bat` file any argument holding a cmd.exe metacharacter, which every prompt does,
 * so a CLI found on PATH as such a shim (npm's global installs) is refused up front.
 */
export function promptRefusal(program: string): string | null {
  const found = Bun.which(program);
  if (!found) {
    return `${program} is not on PATH`;
  }
  if (WIN && BATCH_FILE.test(found)) {
    return `${program} is ${found}, a batch shim that cannot be passed a prompt on Windows. Install it as an .exe (with \`bun add -g\`, or the vendor's Windows installer) and put that first on PATH`;
  }
  return null;
}

const POSIX_SHELL = "/bin/sh";
const GIT_ROOT_FROM_EXEC_PATH = ["..", "..", ".."];
let windowsShell: string | undefined;

// Git for Windows always ships sh.exe, and Alphonse already requires git, so its shell stands in
// for /bin/sh even when Git's usr/bin is not on PATH.
function gitForWindowsShell(): string {
  const execPath = Bun.spawnSync(["git", "--exec-path"]).stdout.toString().trim();
  const bundled = join(execPath, ...GIT_ROOT_FROM_EXEC_PATH, "usr", "bin", "sh.exe");
  return existsSync(bundled) ? bundled : (Bun.which("sh") ?? POSIX_SHELL);
}

/**
 * `argv` ready to run on this computer: a leading `/bin/sh` becomes Git for Windows' `sh.exe`
 * on Windows, so the same shell scripts run everywhere. Leave argv bound for a Linux sandbox alone.
 */
export function hostArgv(argv: string[]): string[] {
  const [program, ...rest] = argv;
  if (!WIN || program !== POSIX_SHELL) {
    return argv;
  }
  windowsShell ??= gitForWindowsShell();
  return [windowsShell, ...rest];
}

export function spawnDetached(
  argv: [string, ...string[]],
  options: SpawnOptions = {},
): ChildProcess {
  const [cmd, ...args] = argv;
  return spawn(cmd, args, { ...options, detached: true, windowsHide: true });
}
