import { closeSync, constants, mkdirSync, openSync, writeSync } from "node:fs";
import { join } from "node:path";
import { pyDumps } from "./json.ts";

const AUDIT_LOG_MODE = 0o644;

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
    AUDIT_LOG_MODE,
  );
  try {
    const line = Buffer.from(auditLine(actor, action, job, detail));
    const written = writeSync(fd, line);
    if (written !== line.length) {
      throw new Error(`audit.log: wrote ${written} of ${line.length} bytes`);
    }
  } finally {
    closeSync(fd);
  }
}
