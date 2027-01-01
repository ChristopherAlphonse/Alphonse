# Locking with flock

Alphonse keeps all project state in plain files, so it uses file locks to stop two processes from changing the same state at once. Every lock goes through `flock`, a POSIX (Portable Operating System Interface) system call, wrapped in `src/lib/lock.ts`. This page explains what `flock` does, why Alphonse chose it, the two helpers that wrap it, and every lock file the code takes.

## What flock does

`flock` puts an advisory, exclusive lock on an open file. Only one process can hold the lock at a time. A second process that asks for it either waits until the holder lets go or, in non‑blocking mode, gets an error right away.

The operating system releases the lock when the holder closes the file or exits for any reason, including a crash or `kill -9`. Because of that, a lock can’t go stale: there is no PID file to clean up and no timeout to tune. “Advisory” means the lock only stops processes that also call `flock` on the same file. Reading or writing the file without it still works, so every writer in Alphonse must take the lock first.

## Why Alphonse calls the OS directly

Bun has no built‑in file lock, so `src/lib/lock.ts` loads one with `bun:ffi`, Bun’s foreign function interface, and caches it for later calls. [Decision records](decisions.md) cover the trade‑off against a lock package.

| Platform       | Native call                                                                                                                                                                                                                                                                                                                                                      |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Linux, macOS   | `flock` from the C standard library (`libc.so.6` or `libc.dylib`).                                                                                                                                                                                                                                                                                               |
| Native Windows | `LockFileEx` from kernel32, over the whole file. It is exclusive, can fail at once instead of waiting, and Windows releases it when the handle closes or the process exits, so it keeps the `flock` contract. Bun keeps its own table of file descriptors, so the descriptor is turned into a Windows handle with the `uv_get_osfhandle` that `bun.exe` exports. |

Locks and the other process primitives work on native Windows. [Risk R2](risks.md) lists what is not yet proven there.

## The two helpers

`src/lib/lock.ts` exports two functions. Call sites that only need to guard one short write use `flock`, and commands that change job state use `locked`.

| Helper                       | Use it for                                   | Behavior                                                                                                                                                                                                |
| ---------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flock(fd, path, mode)`      | A lock on a file you already opened          | Takes an exclusive lock on `fd`. Blocks by default. With mode `"fail-if-busy"`, throws `LockBusy` if another process holds it. Throws a plain `Error` on any other failure.                             |
| `locked(stateDir, fn, mode)` | Running a whole command under the state lock | Creates `stateDir`, locks `stateDir/job.lock`, runs `fn`, then closes the file to release the lock. Re‑entrant: a nested `locked` call on the same directory runs `fn` directly instead of deadlocking. |

The caller owns the file descriptor with `flock`, so it must keep the file open for as long as it needs the lock and close it after. Closing the descriptor is the unlock.

```typescript
import { closeSync, openSync } from "node:fs";
import { LockBusy, flock } from "../../lib/lock.ts";

const fd = openSync(lockPath, "w");
try {
  flock(fd, lockPath, "fail-if-busy");
  // work that needs the lock
} catch (error) {
  if (error instanceof LockBusy) {
    // another process holds it
  }
  throw error;
} finally {
  closeSync(fd);
}
```

## Every lock file

Each lock guards one resource, and the code picks blocking or non‑blocking by whether waiting makes sense. Paths are relative to the project root.

| Lock file                             | Taken by                                                                                                                                              | Mode                 | What it prevents                                                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `.planning/alphonse/job.lock`         | Every state‑changing `bin/job` command through `serialized` in `src/job/commands/shared.ts`, and `bin/job pipeline` in `src/job/pipeline/commands.ts` | Blocking, re‑entrant | Two commands writing `job.json`, the audit log or the pipeline at once                                                              |
| `.planning/alphonse/tick-loop.lock`   | `claimLoopSlot` in `src/tick/run/loop.ts`                                                                                                             | Non‑blocking         | A second tick loop in the same project. It exits with “another tick loop is already running for this project”.                      |
| `.planning/alphonse/run/agent.lock`   | `runAgent` in `src/tick/run/agent.ts` (tick passes)                                                                                                   | Blocking             | Two agents running in one project. A tick pass waits for the slot.                                                                  |
| `.planning/alphonse/run/agent.lock`   | `runAgent` in `src/board/engines/run.ts` (board chat)                                                                                                 | Non‑blocking         | The same rule from the board side. The chat replies “another agent is running for this project (one at a time)” instead of waiting. |
| `.planning/alphonse/owners.lock`      | `registerOwner` in `src/job/owners.ts`                                                                                                                | Blocking             | Two sessions rewriting `owners.json` at once and losing an entry                                                                    |
| `.planning/alphonse-board/watch.lock` | `cmdEnsure` in `src/board/process/lifecycle.ts` and the post‑sync restart in `src/board/process/admin.ts`                                             | Blocking             | Two processes starting or replacing the board server at the same time                                                               |

## When a lock blocks you

A held lock means another process is working. Find the holder with `bin/job procs`, then wait for it or stop it. Deleting a `.lock` file doesn’t release the lock: the holder keeps its lock on the old file, and the next process locks a new file, so two processes end up running at once.
