import { dlopen, FFIType } from "bun:ffi";
import { closeSync, mkdirSync } from "node:fs";
import { openPlain } from "./plain-file.ts";
import { join } from "node:path";
import { assertPosix } from "./compat.ts";

const LOCK_EX = 2;
const LOCK_NB = 4;

export class LockBusy extends Error {
  constructor(path: string) {
    super(`${path} is locked by another process`);
    this.name = "LockBusy";
  }
}

type FlockFn = (fd: number, op: number) => number;
let flockFn: FlockFn | undefined;

function libcFlock(): FlockFn {
  if (!flockFn) {
    assertPosix("flock");
    const lib = process.platform === "darwin" ? "libc.dylib" : "libc.so.6";
    flockFn = dlopen(lib, { flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 } })
      .symbols.flock;
  }
  return flockFn;
}

/** `wait` blocks until the lock is free; `fail-if-busy` throws {@link LockBusy} at once instead. */
export type LockMode = "wait" | "fail-if-busy";

/**
 * Takes an exclusive `flock` on `fd`, held until the descriptor is closed.
 *
 * @throws LockBusy in `fail-if-busy` mode when another process holds the lock.
 */
export function flock(fd: number, path: string, mode: LockMode = "wait"): void {
  const failsIfBusy = mode === "fail-if-busy";
  const rc = libcFlock()(fd, LOCK_EX | (failsIfBusy ? LOCK_NB : 0));
  if (rc !== 0) {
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
