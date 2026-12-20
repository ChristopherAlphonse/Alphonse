import { afterAll, afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { pidAlive, procStart } from "../../lib/compat.ts";
import { Refused } from "../../lib/errors.ts";
import { TICK } from "../core/env.ts";
import { stopLoop } from "../run/stop.ts";

const STUBBORN_TIMEOUT_MS = 20_000;
const KEEP_ALIVE = "setInterval(() => {}, 1000);";
const IGNORE_TERM = `process.on("SIGTERM", () => {}); console.log("ready"); ${KEEP_ALIVE}`;

const dir = mkdtempSync(join(tmpdir(), "alphonse-tick-stop-"));
const pidFile = join(dir, "tick-loop.pid");
const children: Subprocess[] = [];

afterEach(() => {
  for (const child of children.splice(0)) {
    child.kill("SIGKILL");
  }
  rmSync(pidFile, { force: true });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function spawnWith(script: string, ...argv: string[]): Promise<Subprocess<"ignore", "pipe">> {
  const child = Bun.spawn([process.execPath, "-e", script, ...argv], { stdout: "pipe" });
  children.push(child);
  if (script === IGNORE_TERM) {
    await child.stdout.getReader().read();
  }
  return child;
}

const record = (pid: number) =>
  writeFileSync(pidFile, JSON.stringify({ pid, start: procStart(pid) }));

test("no PID file means no loop is running", async () => {
  expect(await stopLoop(pidFile)).toEqual({ status: "not-running" });
});

test("a PID file whose process is not a tick loop is left alone", async () => {
  const other = await spawnWith(KEEP_ALIVE, "not-the-loop");
  record(other.pid);
  expect(await stopLoop(pidFile)).toEqual({ status: "not-running" });
  expect(pidAlive(other.pid)).toBe(true);
});

test("a recorded start time that no longer matches the pid is not signalled", async () => {
  const loop = await spawnWith(KEEP_ALIVE, TICK, "loop");
  writeFileSync(pidFile, JSON.stringify({ pid: loop.pid, start: "reused" }));
  expect(await stopLoop(pidFile)).toEqual({ status: "not-running" });
  expect(pidAlive(loop.pid)).toBe(true);
});

test("a running tick loop is stopped and has exited when stopLoop returns", async () => {
  const loop = await spawnWith(KEEP_ALIVE, TICK, "loop");
  record(loop.pid);
  expect(await stopLoop(pidFile)).toEqual({ status: "stopped", pid: loop.pid });
  await loop.exited;
  expect(loop.signalCode).toBe("SIGTERM");
});

test(
  "a loop that outlives the wait is refused, not reported as stopped",
  async () => {
    const stubborn = await spawnWith(IGNORE_TERM, TICK, "loop");
    record(stubborn.pid);
    const failure = await stopLoop(pidFile).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Refused);
    expect(failure).toMatchObject({ message: `the tick loop (pid ${stubborn.pid}) did not stop` });
  },
  STUBBORN_TIMEOUT_MS,
);
