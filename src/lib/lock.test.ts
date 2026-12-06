import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { locked, LockBusy } from "./lock.ts";

const state = join(mkdtempSync(join(tmpdir(), "lock-test-")), "state");
const here = join(import.meta.dir, "lock.ts");

// A second process takes the lock and holds it until its stdin closes.
function holder() {
  const code = `import { locked } from ${JSON.stringify(here)}; locked(${JSON.stringify(state)}, () => { console.log("held"); require("node:fs").readSync(0, Buffer.alloc(1)); });`;
  return Bun.spawn(["bun", "-e", code], { stdin: "pipe", stdout: "pipe" });
}

test("runs the function, returns its value, and creates the state folder", () => {
  expect(locked(state, () => 42)).toBe(42);
});

test("is re-entrant in one process", () => {
  expect(locked(state, () => locked(state, () => "inner", true))).toBe("inner");
});

test("a second process holds it: nonblock throws LockBusy, then it frees on release", async () => {
  const p = holder();
  const reader = p.stdout.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toContain("held");
  expect(() => locked(state, () => 1, true)).toThrow(LockBusy);
  await p.stdin.end();
  await p.exited;
  expect(locked(state, () => "free", true)).toBe("free");
});

test("a killed holder frees the lock", async () => {
  const p = holder();
  await p.stdout.getReader().read();
  p.kill("SIGKILL");
  await p.exited;
  expect(locked(state, () => "free", true)).toBe("free");
});

test("the lock is released when the function throws", () => {
  expect(() =>
    locked(state, () => {
      throw new Error("boom");
    }),
  ).toThrow("boom");
  expect(locked(state, () => "free", true)).toBe("free");
});
