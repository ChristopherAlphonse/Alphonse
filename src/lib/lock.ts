import { dlopen, FFIType } from "bun:ffi";
import { closeSync, mkdirSync, openSync } from "node:fs";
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

export function flock(fd: number, path: string, nonblock = false): void {
  const rc = libcFlock()(fd, LOCK_EX | (nonblock ? LOCK_NB : 0));
  if (rc !== 0) {
    if (nonblock) {
      throw new LockBusy(path);
    }
    throw new Error(`flock failed on ${path}`);
  }
}

let depth = 0;

export function locked<T>(stateDir: string, fn: () => T, nonblock = false): T {
  if (depth > 0) {
    depth++;
    try {
      return fn();
    } finally {
      depth--;
    }
  }
  mkdirSync(stateDir, { recursive: true });
  const path = join(stateDir, "job.lock");
  const fd = openSync(path, "w");
  try {
    flock(fd, path, nonblock);
    depth = 1;
    try {
      return fn();
    } finally {
      depth = 0;
    }
  } finally {
    closeSync(fd);
  }
}
