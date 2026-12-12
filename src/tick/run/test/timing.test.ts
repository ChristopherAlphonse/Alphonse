import { expect, test } from "bun:test";
import { Interrupted, MS_PER_SECOND, sleep } from "../timing.ts";

test("a second is 1000 milliseconds", () => {
  expect(MS_PER_SECOND).toBe(1000);
});

test("sleep waits about the time asked", async () => {
  const started = performance.now();
  await sleep(60);
  expect(performance.now() - started).toBeGreaterThanOrEqual(55);
});

test("sleep ends early, without an error, when the signal aborts", async () => {
  const ctl = new AbortController();
  const started = performance.now();
  setTimeout(() => ctl.abort(), 20);
  await sleep(5000, ctl.signal);
  expect(performance.now() - started).toBeLessThan(1000);
});

test("Interrupted is an Error that callers can tell apart from other failures", () => {
  const error = new Interrupted();
  expect(error).toBeInstanceOf(Error);
  expect(error).toBeInstanceOf(Interrupted);
  expect(new Error("x")).not.toBeInstanceOf(Interrupted);
});
