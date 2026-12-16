import { readFileSync } from "node:fs";
import { join } from "node:path";
import { commandOf, procStart, terminate } from "../../lib/compat.ts";
import { obj } from "../../lib/value.ts";
import { TICK } from "../core/env.ts";
import { STATE } from "./state.ts";
import { sleep } from "./timing.ts";

const MAX_PID_WAITS = 100;
const PID_POLL_MS = 100;

function readLoopRecord(): { pid: number; start: unknown } | null {
  try {
    const info = obj(JSON.parse(readFileSync(join(STATE, "tick-loop.pid"), "utf8")));
    const pid = Number(info["pid"]);
    return Number.isInteger(pid) ? { pid, start: info["start"] } : null;
  } catch {
    return null;
  }
}

export async function cmdStop(): Promise<void> {
  const record = readLoopRecord();
  if (!record) {
    console.log("no loop running");
    return;
  }
  const { pid, start } = record;
  const command = commandOf(pid);
  const isOurLoop =
    start !== null &&
    start !== undefined &&
    procStart(pid) === start &&
    command.includes(TICK) &&
    command.includes("loop");
  if (!isOurLoop) {
    console.log("no loop running");
    return;
  }
  terminate(pid);
  for (let attempt = 0; attempt < MAX_PID_WAITS && procStart(pid) === start; attempt++) {
    await sleep(PID_POLL_MS);
  }
  console.log(`stopped loop ${pid}`);
}
