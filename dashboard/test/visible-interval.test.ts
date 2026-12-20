import { afterEach, beforeEach, expect, test } from "bun:test";
import { everyVisible } from "../lib/visible-interval.ts";

const TICK_MS = 10;
const SEVERAL_TICKS_MS = 60;

const globals = globalThis as Record<string, unknown>;
const page = Object.assign(new EventTarget(), { hidden: false });

beforeEach(() => {
  page.hidden = false;
  globals["document"] = page;
  globals["window"] = { setInterval, clearInterval };
});
afterEach(() => {
  delete globals["document"];
  delete globals["window"];
});

function counter() {
  const calls = { count: 0 };
  return {
    calls,
    tick: () => {
      calls.count++;
    },
  };
}

test("ticks on the interval while the page is visible", async () => {
  const { calls, tick } = counter();
  const stop = everyVisible(tick, TICK_MS);
  await Bun.sleep(SEVERAL_TICKS_MS);
  stop();
  expect(calls.count).toBeGreaterThan(1);
});

test("a hidden page makes no ticks, and showing it again ticks at once", async () => {
  const { calls, tick } = counter();
  page.hidden = true;
  const stop = everyVisible(tick, TICK_MS);
  await Bun.sleep(SEVERAL_TICKS_MS);
  expect(calls.count).toBe(0);
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  expect(calls.count).toBe(1);
  stop();
});

test("after cleanup neither the timer nor a visibility change ticks", async () => {
  const { calls, tick } = counter();
  everyVisible(tick, TICK_MS)();
  page.dispatchEvent(new Event("visibilitychange"));
  await Bun.sleep(SEVERAL_TICKS_MS);
  expect(calls.count).toBe(0);
});
