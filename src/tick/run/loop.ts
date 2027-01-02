import { mkdirSync } from "node:fs";
import { openPlain, replaceFile } from "../../lib/plain-file.ts";
import { join } from "node:path";
import { forwardAudit, startForwarding } from "../../job/audit-forward.ts";
import { exitWhenOrphaned, registerOwner } from "../../job/owners.ts";
import { procStart, terminate } from "../../lib/compat.ts";
import { formatJson } from "../../lib/json.ts";
import { LockBusy, flock } from "../../lib/lock.ts";
import { type Harness, ROOT, die } from "../core/env.ts";
import { policyGaps } from "../core/gaps.ts";
import { assertPolicyReady, cmdInstall } from "../install/policy.ts";
import { driveRows } from "./drive.ts";
import { jobCommand } from "./jobs.ts";
import { Interrupted, MS_PER_SECOND, sleep } from "./timing.ts";

const clock = () => new Date().toLocaleTimeString("en-GB");

function alertUnmanaged(seen: Set<string>): Set<string> {
  const now = new Set(
    jobCommand("procs")
      .out.split("\n")
      .filter((line) => line.startsWith("UNMANAGED"))
      .map((line) => {
        const [, , pid = ""] = line.split(/\s+/);
        return pid;
      }),
  );
  const fresh = [...now].filter((pid) => !seen.has(pid)).sort();
  if (fresh.length) {
    console.log(
      `alert: unmanaged agent process(es) ${fresh.join(", ")}. Run \`job procs\` to see them.`,
    );
  }
  return now;
}

/*
 * Without its generated files every pass fails at once with an exit code that names no cause, so a
 * file that went missing while the loop ran is put back, and one that cannot be ends the loop.
 */
function restorePolicy(harness: Harness, announce: (line: string) => void): void {
  const gaps = policyGaps(harness);
  if (gaps.length) {
    announce(
      `restored the ${harness} files Alphonse needs: ${gaps.length} were missing or changed`,
    );
    cmdInstall(harness);
  }
  assertPolicyReady(harness);
}

function claimLoopSlot(): void {
  const state = join(ROOT, ".planning", "alphonse");
  mkdirSync(state, { recursive: true });
  const lockPath = join(state, "tick-loop.lock");
  const lock = openPlain(lockPath, "replace"); // held open for the lock
  try {
    flock(lock, lockPath, "fail-if-busy");
  } catch (error) {
    if (error instanceof LockBusy) {
      die("another tick loop is already running for this project");
    }
    throw error;
  }
  replaceFile(
    join(state, "tick-loop.pid"),
    formatJson({ pid: process.pid, start: procStart(process.pid) }),
  );
}

export async function cmdLoop(harness: Harness, seconds: number, once: boolean): Promise<void> {
  if (policyGaps(harness).length) {
    cmdInstall(harness);
  }
  assertPolicyReady(harness);
  claimLoopSlot();
  registerOwner(ROOT);
  // The owner watcher and `kill` use SIGTERM, and it takes the same Ctrl-C path.
  const ctl = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => ctl.abort());
  }
  void exitWhenOrphaned(ROOT, () => terminate(process.pid));
  startForwarding();
  const stalls = new Map<string, number>();
  let last: string | null = null;
  let seen = new Set<string>();
  const announce = (line: string) => {
    console.log(`${clock()} ${line}`);
    last = null; // so a repeated status still prints, and no start line is left without its result
  };
  try {
    while (!ctl.signal.aborted) {
      seen = alertUnmanaged(seen);
      const { status, hasProgress } = await driveRows(harness, stalls, ctl.signal, announce, () =>
        restorePolicy(harness, announce),
      );
      if (status !== last) {
        console.log(`${clock()} ${status}`);
        last = status;
      }
      if (once) {
        const problem = await forwardAudit();
        if (problem) {
          console.error(problem);
        }
        return;
      }
      // A zero sleep still yields, so a signal that arrived during a synchronous gate stops the loop here.
      await sleep(hasProgress ? 0 : seconds * MS_PER_SECOND, ctl.signal);
    }
  } catch (error) {
    if (!(error instanceof Interrupted)) {
      throw error;
    }
  }
}
