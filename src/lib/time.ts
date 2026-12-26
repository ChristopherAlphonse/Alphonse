import {
  closeSync,
  constants,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  writeSync,
} from "node:fs";
import { replaceFile } from "./plain-file.ts";
import { join } from "node:path";
import { formatJson } from "./json.ts";
import { isObj } from "./value.ts";

const AUDIT_LOG_MODE = 0o644;

export const BROKEN_SEAL_REASON =
  "audit.log was replaced or truncated since it was sealed; use Restore audit history";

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
  return `${formatJson({ ts, actor, action, job, detail })}\n`;
}

type Seal = { dev: number; ino: number; bytes: number; reported: boolean };

const SEAL_FILE = "audit.seal";
const SEAL_MODE = 0o644;

function readSeal(stateDir: string): Seal | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(stateDir, SEAL_FILE), "utf8"));
    if (!isObj(raw)) {
      return null;
    }
    const { dev, ino, bytes, reported } = raw;
    if (typeof dev !== "number" || typeof ino !== "number" || typeof bytes !== "number") {
      return null;
    }
    return { dev, ino, bytes, reported: reported === true };
  } catch {
    return null;
  }
}

function writeSeal(stateDir: string, seal: Seal): void {
  const tmp = join(stateDir, `${SEAL_FILE}.${process.pid}.tmp`);
  replaceFile(tmp, JSON.stringify(seal), SEAL_MODE);
  renameSync(tmp, join(stateDir, SEAL_FILE));
}

export function auditSealBroken(stateDir: string): boolean {
  const seal = readSeal(stateDir);
  if (!seal) {
    return false;
  }
  try {
    const log = statSync(join(stateDir, "audit.log"));
    return log.dev !== seal.dev || log.ino !== seal.ino || log.size < seal.bytes;
  } catch {
    return true;
  }
}

export function resealAudit(stateDir: string): void {
  const log = statSync(join(stateDir, "audit.log"));
  writeSeal(stateDir, { dev: log.dev, ino: log.ino, bytes: log.size, reported: false });
}

function keepSeal(stateDir: string, dev: number, ino: number, size: number): boolean {
  const seal = readSeal(stateDir);
  if (!seal) {
    writeSeal(stateDir, { dev, ino, bytes: size, reported: false });
    return false;
  }
  const broken = seal.dev !== dev || seal.ino !== ino || size < seal.bytes;
  if (!broken) {
    writeSeal(stateDir, { dev, ino, bytes: Math.max(seal.bytes, size), reported: false });
    return false;
  }
  if (seal.reported) {
    return false;
  }
  writeSeal(stateDir, { ...seal, reported: true });
  return true;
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
    constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW,
    AUDIT_LOG_MODE,
  );
  let report = false;
  try {
    const line = Buffer.from(auditLine(actor, action, job, detail));
    const written = writeSync(fd, line);
    if (written !== line.length) {
      throw new Error(`audit.log: wrote ${written} of ${line.length} bytes`);
    }
    try {
      const { dev, ino, size } = fstatSync(fd);
      report = !process.env["ALPHONSE_IN_SBX"] && keepSeal(stateDir, dev, ino, size);
    } catch {
      // the append is the record; a seal that cannot be written must not fail it
    }
  } finally {
    closeSync(fd);
  }
  if (report) {
    audit(stateDir, "tick", "violation", "", BROKEN_SEAL_REASON);
  }
}
