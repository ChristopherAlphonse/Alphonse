import { dlopen, FFIType, ptr } from "bun:ffi";
import { closeSync, mkdirSync } from "node:fs";
import { openPlain } from "./plain-file.ts";
import { join } from "node:path";

const LOCK_EX = 2;
const LOCK_NB = 4;
const LOCKFILE_FAIL_IMMEDIATELY = 1;
const LOCKFILE_EXCLUSIVE_LOCK = 2;
const LOCKFILE_RESERVED = 0;
const OVERLAPPED_BYTES = 32;
const WHOLE_FILE_BYTES_PART = 0xff_ff_ff_ff;

export class LockBusy extends Error {
  constructor(path: string) {
    super(`${path} is locked by another process`);
    this.name = "LockBusy";
  }
}

/** `wait` blocks until the lock is free; `fail-if-busy` throws {@link LockBusy} at once instead. */
export type LockMode = "wait" | "fail-if-busy";

type LockFn = (fd: number, mode: LockMode) => boolean;
let lockFn: LockFn | undefined;

function libcFlock(): LockFn {
  const lib = process.platform === "darwin" ? "libc.dylib" : "libc.so.6";
  const { flock: call } = dlopen(lib, {
    flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  }).symbols;
  return (fd, mode) => call(fd, LOCK_EX | (mode === "fail-if-busy" ? LOCK_NB : 0)) === 0;
}

// Windows has no flock. LockFileEx on the whole file gives the same contract: exclusive,
// optionally non-blocking, and released when the handle closes or the process dies.
// Bun keeps its own libuv fd table, so the fd must be mapped to a handle through the
// uv_get_osfhandle that bun.exe exports; ucrtbase's _get_osfhandle aborts on it.
function windowsLockFileEx(): LockFn {
  const { uv_get_osfhandle: osHandle } = dlopen(process.execPath, {
    uv_get_osfhandle: { args: [FFIType.i32], returns: FFIType.i64 },
  }).symbols;
  const { LockFileEx: call } = dlopen("kernel32.dll", {
    LockFileEx: {
      args: [FFIType.i64, FFIType.u32, FFIType.u32, FFIType.u32, FFIType.u32, FFIType.ptr],
      returns: FFIType.i32,
    },
  }).symbols;
  return (fd, mode) => {
    const overlapped = new Uint8Array(OVERLAPPED_BYTES);
    const flags =
      LOCKFILE_EXCLUSIVE_LOCK | (mode === "fail-if-busy" ? LOCKFILE_FAIL_IMMEDIATELY : 0);
    return (
      call(
        osHandle(fd),
        flags,
        LOCKFILE_RESERVED,
        WHOLE_FILE_BYTES_PART,
        WHOLE_FILE_BYTES_PART,
        ptr(overlapped),
      ) !== 0
    );
  };
}

function platformLock(): LockFn {
  lockFn ??= process.platform === "win32" ? windowsLockFileEx() : libcFlock();
  return lockFn;
}

/**
 * Takes an exclusive lock on `fd`, held until the descriptor is closed: `flock` on Linux and
 * macOS, `LockFileEx` over the whole file on Windows.
 *
 * @throws LockBusy in `fail-if-busy` mode when another process holds the lock.
 */
export function flock(fd: number, path: string, mode: LockMode = "wait"): void {
  const failsIfBusy = mode === "fail-if-busy";
  if (!platformLock()(fd, mode)) {
    if (failsIfBusy) {
      throw new LockBusy(path);
    }
    throw new Error(`flock failed on ${path}`);
  }
}

// The state dir this process already holds the lock for, so a nested call does not deadlock.
let heldDir: string | null = null;

export function locked<Result>(
  stateDir: string,
  fn: () => Result,
  mode: LockMode = "wait",
): Result {
  if (heldDir === stateDir) {
    return fn();
  }
  mkdirSync(stateDir, { recursive: true });
  const path = join(stateDir, "job.lock");
  const fd = openPlain(path, "replace");
  try {
    flock(fd, path, mode);
    const previous = heldDir;
    heldDir = stateDir;
    try {
      return fn();
    } finally {
      heldDir = previous;
    }
  } finally {
    closeSync(fd);
  }
}
