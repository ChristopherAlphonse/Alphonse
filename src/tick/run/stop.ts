import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ProcessGone, alive, commandOf, procStart, terminate } from "../../lib/compat.ts";
import { die } from "../../lib/errors.ts";
import { obj } from "../../lib/value.ts";
import { TICK } from "../core/env.ts";
import { STATE } from "./state.ts";
import { sleep } from "./timing.ts";

const MAX_PID_WAITS = 100;
const PID_POLL_MS = 100;
const LOOP_PIDFILE = join(STATE, "tick-loop.pid");

function readLoopRecord(pidFile: string): { pid: number; start: unknown } | null {
  try {
    const info = obj(JSON.parse(readFileSync(pidFile, "utf8")));
    const pid = Number(info["pid"]);
    return Number.isInteger(pid) ? { pid, start: info["start"] } : null;
  } catch {
    return null;
  }
}

/** What {@link stopLoop} found: no tick loop of ours behind the PID file, or one it stopped. */
export type StopLoopResult = { status: "not-running" } | { status: "stopped"; pid: number };

/**
 * Stops the tick loop recorded in `pidFile` and waits until its process has exited.
 *
 * Signals the recorded pid only while it is still the same process (same start time) and its
 * command is `tick ... loop`, so a pid the OS has reused is never signalled.
 *
 * @throws Refused when the loop is still running once the wait is over.
 */
export async function stopLoop(pidFile: string = LOOP_PIDFILE): Promise<StopLoopResult> {
  const record = readLoopRecord(pidFile);
  if (!record) {
    return { status: "not-running" };
  }
  const { pid, start } = record;
  const hasStart = typeof start === "number" || typeof start === "string";
  const command = commandOf(pid);
  const isOurLoop =
    hasStart && procStart(pid) === start && command.includes(TICK) && command.includes("loop");
  if (!isOurLoop) {
    return { status: "not-running" };
  }
  try {
    terminate(pid);
  } catch (error) {
    if (!(error instanceof ProcessGone)) {
      throw error;
    }
  }
  for (let attempt = 0; attempt < MAX_PID_WAITS; attempt++) {
    if (!alive(pid, start)) {
      return { status: "stopped", pid };
    }
    await sleep(PID_POLL_MS);
  }
  return die(`the tick loop (pid ${pid}) did not stop`);
}

export async function cmdStop(): Promise<void> {
  const result = await stopLoop();
  console.log(result.status === "stopped" ? `stopped loop ${result.pid}` : "no loop running");
}
