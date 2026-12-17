import { expect, test } from "bun:test";
import { localTime } from "@/board/sessions-data.ts";

test("an audit timestamp is shown in the viewer's time zone", () => {
  const utc = "2026-12-17T20:34:28Z";
  const date = new Date(utc);
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  expect(localTime(utc)).toBe(`${day} ${clock}`);
});

test("text that is not a time is shown as is", () => {
  expect(localTime("")).toBe("");
});
