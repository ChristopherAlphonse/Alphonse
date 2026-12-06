import { closeSync, constants, mkdirSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";
import { pyDumps } from "./json.ts";

/** UTC, to the second, like `2026-12-05T10:00:00Z`. */
export function now(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function auditLine(
  actor: string,
  action: string,
  job: string,
  detail: string,
  ts = now(),
): string {
  return `${pyDumps({ ts, actor, action, job, detail })}\n`;
}

/** Append one line to `<state>/audit.log` with a single O_APPEND write, so concurrent writers never interleave. */
export function audit(
  stateDir: string,
  actor: string,
  action: string,
  job = "",
  detail = "",
): void {
  mkdirSync(stateDir, { recursive: true });
  const fd = openSync(
    join(stateDir, "audit.log"),
    constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT,
    0o644,
  );
  try {
    writeSync(fd, auditLine(actor, action, job, detail));
  } finally {
    closeSync(fd);
  }
}
