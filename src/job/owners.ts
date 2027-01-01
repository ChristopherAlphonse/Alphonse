import { closeSync, mkdirSync, renameSync } from "node:fs";
import { openPlain, replaceFile } from "../lib/plain-file.ts";
import { basename, join } from "node:path";
import { alive, procStart, procTable } from "../lib/compat.ts";
import { flock } from "../lib/lock.ts";
import { formatJson, readJson } from "../lib/json.ts";
import { audit } from "../lib/time.ts";
import { arr, isObj } from "../lib/value.ts";

const MAX_ANCESTOR_STEPS = 40;
const PS_COLUMNS = 3;
const MS_PER_SECOND = 1000;
const DEFAULT_GRACE_SECONDS = 5;
const DEFAULT_POLL_SECONDS = 2;
const INIT_PID = 1;

const HARNESS_NAMES = ["claude", "opencode", "kiro"];
export type Owner = { pid: number; start: number | string | null; harness?: string };

const stateDir = (root: string) => join(root, ".planning", "alphonse");

/** Program name of a command line: no folder, quotes or .exe, so a quoted claude.exe path reads as `claude`. */
export function exeName(command: string): string {
  const trimmed = command.trim();
  const [first = ""] = trimmed.startsWith('"')
    ? trimmed.replace(/^"+/, "").split('"')
    : trimmed.split(" ");
  return basename(first.replaceAll("\\", "/")).replace(/\.(exe|cmd|bat)$/i, "");
}

// The step limit also breaks ppid cycles, which pid reuse on Windows can create.
function windowsOwner(): Owner | null {
  const table = procTable();
  let pid = process.ppid;
  for (let step = 0; step < MAX_ANCESTOR_STEPS; step++) {
    const row = table.get(pid);
    if (!row) {
      return null;
    }
    const exe = exeName(row.command);
    const harness = HARNESS_NAMES.find((name) => exe.startsWith(name));
    if (harness) {
      return { pid, start: procStart(pid), harness };
    }
    pid = row.ppid;
  }
  return null;
}

export function findOwner(): Owner | null {
  const named = process.env["ALPHONSE_OWNER_PID"] ?? "";
  if (/^\d+$/.test(named)) {
    return { pid: Number(named), start: procStart(Number(named)) };
  }
  if (process.platform === "win32") {
    return windowsOwner();
  }
  let pid = process.ppid;
  let top: number | null = null;
  for (let step = 0; step < MAX_ANCESTOR_STEPS && pid > INIT_PID; step++) {
    const row = Bun.spawnSync(["ps", "-o", "ppid=,tty=,command=", "-p", String(pid)])
      .stdout.toString()
      .trim()
      .split(/\s+/);
    if (row.length < PS_COLUMNS) {
      break;
    }
    const [ppid = "", tty = "", ...rest] = row;
    const exe = exeName(rest.join(" "));
    const harness = HARNESS_NAMES.find((name) => exe.startsWith(name));
    if (harness) {
      return { pid, start: procStart(pid), harness };
    }
    if (tty !== "??") {
      top = pid;
    }
    pid = Number(ppid);
  }
  return top ? { pid: top, start: procStart(top) } : null;
}

function readOwners(root: string): Owner[] {
  const owners: Owner[] = [];
  for (const item of arr(readJson(join(stateDir(root), "owners.json")))) {
    if (!isObj(item)) {
      continue;
    }
    const pid = Number(item["pid"]);
    const start = item["start"];
    const validStart = typeof start === "number" || typeof start === "string" || start === null;
    const validPid = Number.isInteger(pid) && pid > 0;
    if (!validPid || !validStart) {
      continue;
    }
    const harness = item["harness"];
    owners.push(typeof harness === "string" ? { pid, start, harness } : { pid, start });
  }
  return owners;
}

export function registerOwner(root: string): void {
  const owner = findOwner();
  if (!owner || owner.start === null) {
    return;
  }
  const dir = stateDir(root);
  mkdirSync(dir, { recursive: true });
  const lockPath = join(dir, "owners.lock");
  const fd = openPlain(lockPath, "replace");
  try {
    flock(fd, lockPath);
    const owners = [
      ...readOwners(root).filter(
        (other) => alive(other.pid, other.start) && other.pid !== owner.pid,
      ),
      owner,
    ];
    const tmp = join(dir, "owners.tmp");
    replaceFile(tmp, formatJson(owners));
    renameSync(tmp, join(dir, "owners.json"));
  } finally {
    closeSync(fd);
  }
}

function envDelayMs(name: string, fallbackSeconds: number): number {
  const raw = process.env[name];
  const seconds = raw === undefined ? fallbackSeconds : Number(raw);
  return Number.isFinite(seconds) && seconds >= 0
    ? seconds * MS_PER_SECOND
    : fallbackSeconds * MS_PER_SECOND;
}

export async function exitWhenOrphaned(root: string, onExit: () => void): Promise<void> {
  const grace = envDelayMs("ALPHONSE_OWNER_GRACE", DEFAULT_GRACE_SECONDS);
  const poll = envDelayMs("ALPHONSE_OWNER_POLL", DEFAULT_POLL_SECONDS);
  let gone: number | null = null;
  for (;;) {
    // unref'd, so a finished loop is not kept alive by this watcher
    await new Promise<void>((resolve) => {
      setTimeout(resolve, poll).unref();
    });
    const owners = readOwners(root);
    if (!owners.length) {
      return;
    }
    if (owners.some((owner) => alive(owner.pid, owner.start))) {
      gone = null;
      continue;
    }
    gone ??= Date.now();
    if (Date.now() - gone >= grace) {
      audit(
        stateDir(root),
        "agent",
        "owner-gone",
        "",
        `owners [${owners.map((owner) => owner.pid).join(", ")}] ended, shutting down`,
      );
      onExit();
      return;
    }
  }
}
