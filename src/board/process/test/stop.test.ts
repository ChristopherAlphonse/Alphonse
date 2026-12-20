import { afterAll, afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Subprocess } from "bun";
import { pidAlive } from "../../../lib/compat.ts";
import { Refused } from "../../../lib/errors.ts";
import { SKILL_DIR } from "../../../job/state.ts";
import { stopBoard } from "../lifecycle.ts";

const STUBBORN_TIMEOUT_MS = 10_000;
const UNUSED_PORT = 1;
const BOARD_BIN = join(SKILL_DIR, "bin", "board");
const SERVE = `const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() }); console.log(srv.port);`;
const IGNORE_TERM = `process.on("SIGTERM", () => {}); ${SERVE}`;

const dir = mkdtempSync(join(tmpdir(), "alphonse-board-stop-"));
const watchFile = join(dir, "watch.json");
const children: Subprocess[] = [];

afterEach(() => {
  for (const child of children.splice(0)) {
    child.kill("SIGKILL");
  }
  rmSync(watchFile, { force: true });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function serveAs(
  script: string,
  ...argv: string[]
): Promise<{ child: Subprocess<"ignore", "pipe">; port: number }> {
  const child = Bun.spawn([process.execPath, "-e", script, ...argv], { stdout: "pipe" });
  children.push(child);
  const { value } = await child.stdout.getReader().read();
  return { child, port: Number(new TextDecoder().decode(value).trim()) };
}

const record = (pid: number, port: number) =>
  writeFileSync(watchFile, JSON.stringify({ pid, port, url: `127.0.0.1:${port}/?c=x` }));

test("no watch file means no board is running", async () => {
  expect(await stopBoard(watchFile)).toEqual({ status: "not-running" });
});

test("a stale watch file is removed and nothing is signalled", async () => {
  const { child } = await serveAs(SERVE, BOARD_BIN);
  record(child.pid, UNUSED_PORT);
  expect(await stopBoard(watchFile)).toEqual({ status: "not-running" });
  expect(existsSync(watchFile)).toBe(false);
  expect(pidAlive(child.pid)).toBe(true);
});

test("a listening process that is not the board is left alone", async () => {
  const { child, port } = await serveAs(SERVE, "not-the-board");
  record(child.pid, port);
  expect(await stopBoard(watchFile)).toEqual({ status: "not-running" });
  expect(pidAlive(child.pid)).toBe(true);
});

test("a running board is stopped and has exited when stopBoard returns", async () => {
  const { child, port } = await serveAs(SERVE, BOARD_BIN);
  record(child.pid, port);
  expect(await stopBoard(watchFile)).toEqual({ status: "stopped", pid: child.pid });
  await child.exited;
  expect(child.signalCode).toBe("SIGTERM");
});

test(
  "a board that outlives the wait is refused, not reported as stopped",
  async () => {
    const { child, port } = await serveAs(IGNORE_TERM, BOARD_BIN);
    record(child.pid, port);
    const failure = await stopBoard(watchFile).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(Refused);
    expect(failure).toMatchObject({ message: `the board (pid ${child.pid}) did not stop` });
  },
  STUBBORN_TIMEOUT_MS,
);
