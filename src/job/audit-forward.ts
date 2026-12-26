import { createHash } from "node:crypto";
import { closeSync, existsSync, readFileSync } from "node:fs";
import { openPlain } from "../lib/plain-file.ts";
import { join } from "node:path";
import { EXIT, need } from "../lib/errors.ts";
import { formatJson, writePrivate } from "../lib/json.ts";
import { LockBusy, flock } from "../lib/lock.ts";
import { audit } from "../lib/time.ts";
import { isObj } from "../lib/value.ts";
import { STATE, config } from "./state.ts";

/** Where the forwarder records how much of `audit.log` it has sent. Agents may not write it. */
const FORWARD_STATE_FILE = "audit-forward.json";

/** How often the board and the loop send new audit lines, in milliseconds. */
const FORWARD_INTERVAL_MS = 15_000;

/** The `violation` detail recorded when lines that were already sent have changed. */
const REWRITTEN_REASON =
  "audit.log lines that were already forwarded have changed; the whole log is forwarded again";

const SEND_TIMEOUT_MS = 10_000;
const NEWLINE = "\n";

type Sent = { bytes: number; sha256: string };

const sha256 = (data: Uint8Array): string => createHash("sha256").update(data).digest("hex");
const NOTHING_SENT: Sent = { bytes: 0, sha256: sha256(new Uint8Array()) };

/**
 * The `audit_forward` command from the project config, or null when it is not set.
 *
 * @throws {Refused} when it is not a list of non-empty strings.
 */
function forwardCommand(raw: unknown = config()["audit_forward"]): string[] | null {
  if (raw === undefined) {
    return null;
  }
  const isCommand =
    Array.isArray(raw) &&
    raw.length > 0 &&
    raw.every((part) => typeof part === "string" && part !== "");
  need(isCommand, "audit_forward must be a command as a list of strings");
  return raw;
}

function readSent(path: string): Sent {
  if (!existsSync(path)) {
    return NOTHING_SENT;
  }
  try {
    const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (isObj(raw) && typeof raw["bytes"] === "number" && typeof raw["sha256"] === "string") {
      return { bytes: raw["bytes"], sha256: raw["sha256"] };
    }
  } catch {
    return NOTHING_SENT;
  }
  return NOTHING_SENT;
}

function readLog(): Buffer {
  const path = join(STATE, "audit.log");
  const log = existsSync(path) ? readFileSync(path) : Buffer.alloc(0);
  return log.subarray(0, log.lastIndexOf(NEWLINE) + NEWLINE.length);
}

async function send(command: string[], lines: Uint8Array): Promise<string> {
  const env = { ...process.env };
  delete env["ALPHONSE_HUMAN_KEY"];
  const [program = ""] = command;
  if (!Bun.which(program)) {
    return `audit_forward: ${program} is not on PATH`;
  }
  const child = Bun.spawn(command, {
    stdin: lines,
    stdout: "ignore",
    stderr: "pipe",
    env,
    timeout: SEND_TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
  const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  return code === EXIT.ok ? "" : `audit_forward: ${program} exited ${code}: ${stderr.trim()}`;
}

async function forwardNew(command: string[]): Promise<string> {
  const path = join(STATE, FORWARD_STATE_FILE);
  let sent = readSent(path);
  let log = readLog();
  const isPrefixIntact =
    log.length >= sent.bytes && sha256(log.subarray(0, sent.bytes)) === sent.sha256;
  if (!isPrefixIntact) {
    audit(STATE, "tick", "violation", "", REWRITTEN_REASON);
    sent = NOTHING_SENT;
    writePrivate(path, formatJson(sent));
    log = readLog();
  }
  if (log.length === sent.bytes) {
    return "";
  }
  const problem = await send(command, log.subarray(sent.bytes));
  if (!problem) {
    writePrivate(path, formatJson({ bytes: log.length, sha256: sha256(log) }));
  }
  return problem;
}

/**
 * Sends the audit lines added since the last call to the `audit_forward` command, on its stdin.
 * Lines count as sent only when the command exits 0, so a failed send is repeated on the next
 * call and the receiver can see a line twice. When lines that were already sent have changed, it
 * records a `violation` and sends the whole log again. Does nothing without `audit_forward`, or
 * while another process is sending.
 *
 * @returns what went wrong, or an empty string.
 */
export async function forwardAudit(): Promise<string> {
  const command = forwardCommand();
  if (!command) {
    return "";
  }
  const lockPath = join(STATE, "audit-forward.lock");
  const fd = openPlain(lockPath, "replace");
  try {
    flock(fd, lockPath, "fail-if-busy");
    return await forwardNew(command);
  } catch (error) {
    if (error instanceof LockBusy) {
      return "";
    }
    throw error;
  } finally {
    closeSync(fd);
  }
}

/** Runs {@link forwardAudit} every {@link FORWARD_INTERVAL_MS} and prints each new problem once. */
export function startForwarding(): void {
  let last = "";
  let isRunning = false;
  const run = async () => {
    if (isRunning) {
      return;
    }
    isRunning = true;
    try {
      const problem = await forwardAudit().catch(String);
      if (problem && problem !== last) {
        console.error(problem);
      }
      last = problem;
    } finally {
      isRunning = false;
    }
  };
  void run();
  setInterval(() => void run(), FORWARD_INTERVAL_MS).unref();
}
