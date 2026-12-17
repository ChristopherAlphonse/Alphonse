import { expect, test } from "bun:test";
import { auditSince, tickSince } from "../session-logs.ts";

const local = (hour: number, minute: number) =>
  new Date(2026, 11, 17, hour, minute, 0).toISOString();

test("audit lines from before the session started are dropped", () => {
  const lines = [{ ts: "2026-12-10T10:00:00Z" }, { ts: "2026-12-17T20:00:00Z" }];
  expect(auditSince(lines, "2026-12-17T19:00:00Z")).toEqual([{ ts: "2026-12-17T20:00:00Z" }]);
});

test("loop lines before the session's start time are dropped", () => {
  const lines = ["09:00:00 old", "13:59:59 old", "14:00:05 a", "no clock line", "14:10:00 b"];
  expect(tickSince(lines, local(14, 0))).toEqual(["14:00:05 a", "no clock line", "14:10:00 b"]);
});

test("loop lines from an earlier day are dropped where the clock wraps", () => {
  const lines = ["23:50:00 yesterday", "00:05:00 today", "00:10:00 today"];
  expect(tickSince(lines, local(0, 1))).toEqual(["00:05:00 today", "00:10:00 today"]);
});
