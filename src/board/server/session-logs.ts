import { txt, type Obj } from "../../lib/value.ts";

const CLOCK = /^(\d{2}):(\d{2}):(\d{2}) /;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3600;
const HOUR_GROUP = 1;
const MINUTE_GROUP = 2;
const SECOND_GROUP = 3;

export function auditSince(lines: Obj[], started: string): Obj[] {
  return lines.filter((line) => txt(line["ts"]) >= started);
}

function secondOfDay(line: string): number | null {
  const match = CLOCK.exec(line);
  if (!match) {
    return null;
  }
  return (
    Number(match[HOUR_GROUP]) * SECONDS_PER_HOUR +
    Number(match[MINUTE_GROUP]) * SECONDS_PER_MINUTE +
    Number(match[SECOND_GROUP])
  );
}

// loop.log lines carry only a local HH:MM:SS, so a session's lines are the newest run of lines at or after the start's time of day, stopping where the clock wraps past midnight
export function tickSince(lines: string[], started: string): string[] {
  const date = new Date(started);
  const start =
    date.getHours() * SECONDS_PER_HOUR + date.getMinutes() * SECONDS_PER_MINUTE + date.getSeconds();
  let newer = Infinity;
  let first = lines.length;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const at = secondOfDay(lines[index] ?? "");
    if (at !== null) {
      if (at < start || at > newer) {
        break;
      }
      newer = at;
    }
    first = index;
  }
  return lines.slice(first);
}
