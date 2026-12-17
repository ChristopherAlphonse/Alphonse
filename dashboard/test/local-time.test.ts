import { expect, test } from "bun:test";
import { localTime, twelveHourLine } from "@/board/sessions-data.ts";

test("an audit timestamp is shown in 12-hour local time", () => {
  const shown = localTime("2026-12-17T20:34:28Z");
  expect(shown).toMatch(/^\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}:\d{2} (AM|PM)$/);
  const hour = new Date("2026-12-17T20:34:28Z").getHours();
  const twelve = hour % 12 || 12;
  expect(shown).toContain(` ${twelve}:34:28 ${hour >= 12 ? "PM" : "AM"}`);
});

test("text that is not a time is shown as is", () => {
  expect(localTime("")).toBe("");
});

test("a loop.log line's leading clock is shown in 12-hour time", () => {
  expect(twelveHourLine("14:34:33 idle: nothing to run")).toBe("2:34:33 PM idle: nothing to run");
  expect(twelveHourLine("00:05:00 start")).toBe("12:05:00 AM start");
  expect(twelveHourLine("no clock here")).toBe("no clock here");
});
