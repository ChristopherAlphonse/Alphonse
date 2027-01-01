import { expect, test } from "bun:test";
import {
  alive,
  commandOf,
  killGroup,
  pidAlive,
  ProcessGone,
  procStart,
  procTable,
  spawnDetached,
  terminate,
} from ".././compat.ts";

const wait = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

const IS_WINDOWS = process.platform === "win32";
const GROUP_SETTLE_MS = IS_WINDOWS ? 1500 : 300;
const SLEEP = "setTimeout(() => {}, 60_000)";
const sleeper = (): [string, ...string[]] => [process.execPath, "-e", SLEEP];
const SPAWN_SLEEPER = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(SLEEP)}], { stdio: "ignore" });`;

test("pidAlive: this process yes, a bad or absent pid no", () => {
  expect(pidAlive(process.pid)).toBe(true);
  expect(pidAlive(0)).toBe(false);
  expect(pidAlive(-5)).toBe(false);
  expect(pidAlive(1.5)).toBe(false);
  expect(pidAlive(2 ** 22 + 12345)).toBe(false);
});

test("procStart is stable for a live process and null for a gone one", () => {
  const a = procStart(process.pid);
  expect(a).not.toBeNull();
  expect(procStart(process.pid)).toBe(a);
  expect(alive(process.pid, a)).toBe(true);
  expect(alive(process.pid, null)).toBe(false);
  expect(alive(process.pid, "not the start")).toBe(false);
  expect(procStart(2 ** 22 + 12345)).toBeNull();
});

test("procTable and commandOf see this process", () => {
  const row = procTable().get(process.pid);
  expect(row?.ppid).toBe(process.ppid);
  expect(row?.command).toContain("bun");
  expect(commandOf(process.pid)).toContain("bun");
  expect(commandOf(2 ** 22 + 12345)).toBe("");
});

test("a detached child leads its own group and killGroup stops it and its children", async () => {
  const leader = [process.execPath, "-e", `${SPAWN_SLEEPER} ${SPAWN_SLEEPER} ${SLEEP}`] as const;
  const child = spawnDetached([...leader], { stdio: "ignore" });
  const pid = child.pid ?? 0;
  await wait(GROUP_SETTLE_MS);
  const table = procTable();
  expect(table.get(pid)?.pgid).toBe(pid);
  const members = [pid, ...[...table].filter(([, r]) => r.ppid === pid).map(([p]) => p)];
  expect(members.length).toBeGreaterThanOrEqual(3);
  killGroup(pid);
  await wait(GROUP_SETTLE_MS);
  for (const p of members) {
    expect(pidAlive(p)).toBe(false);
  }
  expect(() => killGroup(pid, "SIGKILL")).toThrow(ProcessGone);
});

const ZOMBIE_SETTLE_MS = 300;

test.skipIf(IS_WINDOWS)(
  "a zombie, exited but not yet reaped by its parent, counts as gone",
  async () => {
    const parent = spawnDetached(["sh", "-c", "sleep 0 & exec sleep 30"], { stdio: "ignore" });
    const parentPid = parent.pid ?? 0;
    await wait(ZOMBIE_SETTLE_MS);
    const [zombie = 0] = [...procTable()].find(([, row]) => row.ppid === parentPid) ?? [];
    expect(zombie).toBeGreaterThan(0);
    expect(pidAlive(parentPid)).toBe(true);
    expect(pidAlive(zombie)).toBe(false);
    expect(alive(zombie, procStart(zombie))).toBe(false);
    killGroup(parentPid, "SIGKILL");
  },
);

test("terminate stops one process and throws ProcessGone once it is gone", async () => {
  const child = spawnDetached(sleeper(), { stdio: "ignore" });
  const pid = child.pid ?? 0;
  terminate(pid);
  await new Promise<void>((resolve) => {
    child.once("exit", () => {
      resolve();
    });
  });
  expect(() => terminate(pid)).toThrow(ProcessGone);
});

test("terminate and killGroup refuse pids that would signal our own group or every process", () => {
  for (const pid of [0, 1, -1, 1.5, Number.NaN]) {
    expect(() => terminate(pid)).toThrow(RangeError);
    expect(() => killGroup(pid)).toThrow(RangeError);
  }
});

test("commandOf has no trailing newline", () => {
  expect(commandOf(process.pid)).toBe(commandOf(process.pid).trim());
});
