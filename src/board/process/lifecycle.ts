import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { commandOf, alive, killGroup, pidAlive, terminate } from "../../lib/compat.ts";
import { EXIT } from "../../lib/errors.ts";
import { pyDumps, writePrivate } from "../../lib/json.ts";
import { flock } from "../../lib/lock.ts";
import { exitWhenOrphaned } from "../../job/owners.ts";
import { clearFinishedRuns } from "../../job/runs.ts";
import {
  CHAT_HASH_FILE,
  HASH_FILE,
  ROOT,
  SKILL_DIR,
  STATE as JOB_STATE,
  audit,
} from "../../job/state.ts";
import { type Obj, isObj, txt } from "../../lib/value.ts";
import { chatKey } from "../engines/ask.ts";
import { rebuildDashboard } from "../server/dashboard.ts";
import { handler, lastRequest } from "../server/handler.ts";
import { secrets, token } from "../server/security.ts";

const PORT_PROBE_TIMEOUT_MS = 300;
const TOKEN_WAIT_MS = 10_000;
const STOP_ATTEMPTS = 30;
const STOP_POLL_MS = 100;
const TOKEN_BYTES = 32;
const CODE_BYTES = 24;
const MAX_IDLE_TIMEOUT_SECONDS = 255;
const MS_PER_SECOND = 1000;
const IDLE_CHECKS_PER_LIMIT = 4;
const MAX_IDLE_CHECK_MS = 5000;

export const state = join(ROOT, ".planning", "alphonse-board");
const WATCH_FILE = "watch.json";
const FIRST_PORT = 8766;
const PORT_TRIES = 11;
const IDLE_EXIT = 1800; // seconds without a request before the board stops itself; ALPHONSE_BOARD_IDLE overrides, 0 turns it off
const OWN = [join(SKILL_DIR, "bin", "board.ts"), join(SKILL_DIR, "bin", "job.ts")];
const BOARD_BIN = join(SKILL_DIR, "bin", "board");

// The board and the job engine run from bin/ and src/, so a change to any of those files makes this board stale.
const sources = (): string[] => [
  ...OWN,
  ...[...new Bun.Glob("**/*.ts").scanSync(join(SKILL_DIR, "src"))]
    .filter((file) => !file.endsWith(".test.ts"))
    .toSorted()
    .map((file) => join(SKILL_DIR, "src", file)),
];
const fingerprint = (): number[][] =>
  sources().map((path) => [Number(statSync(path, { bigint: true }).mtimeNs), statSync(path).size]);
const startedAs = JSON.stringify(fingerprint());

export function stale(): boolean {
  try {
    return JSON.stringify(fingerprint()) !== startedAs;
  } catch {
    return true;
  }
}

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

function listening(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ host: "127.0.0.1", port, timeout: PORT_PROBE_TIMEOUT_MS });
    socket.on("connect", () => {
      socket.destroy();
      done(true);
    });
    socket.on("error", () => done(false));
    socket.on("timeout", () => {
      socket.destroy();
      done(false);
    });
  });
}

function readWatch(): Obj {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(state, WATCH_FILE), "utf8"));
    return isObj(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export interface BoardStart {
  pid: number;
  port: number;
  url: string;
}

export async function startBoard(): Promise<BoardStart | null> {
  const [boardScript = ""] = OWN;
  const child = spawn(process.execPath, [boardScript, "watch", "auto"], {
    cwd: ROOT,
    env: { ...process.env, ALPHONSE_ROOT: ROOT },
    detached: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const line = await new Promise<string>((done) => {
    let buf = "";
    const timer = setTimeout(() => done(""), TOKEN_WAIT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      buf += chunk.toString();
      if (buf.includes("\n")) {
        clearTimeout(timer);
        done(buf);
      }
    });
    child.on("exit", () => {
      clearTimeout(timer);
      done(buf);
    });
  });
  const match = /^watch: (?<url>127\.0\.0\.1:(?<port>\d+)\/\?c=\S+)/.exec(line);
  child.stdout.destroy();
  if (!match || !child.pid) {
    child.kill();
    return null;
  }
  child.unref();
  writePrivate(
    join(state, WATCH_FILE),
    pyDumps({
      pid: child.pid,
      port: Number(match.groups?.["port"]),
      url: match.groups?.["url"] ?? "",
      fingerprint: fingerprint(),
    }),
  );
  return { pid: child.pid, port: Number(match.groups?.["port"]), url: match.groups?.["url"] ?? "" };
}

export async function cmdEnsure(): Promise<void> {
  mkdirSync(state, { recursive: true });
  const lockPath = join(state, "watch.lock");
  const fd = openSync(lockPath, "w");
  try {
    flock(fd, lockPath);
    const info = readWatch();
    const pid = Number(info["pid"]);
    if (info["url"] && pidAlive(pid) && (await listening(Number(info["port"] ?? 0)))) {
      if (JSON.stringify(info["fingerprint"] ?? fingerprint()) === JSON.stringify(fingerprint())) {
        console.log(txt(info["url"]));
        return;
      }
      await cmdStop(true);
      console.error(
        `board replaced: its code changed since it started. The old link (${txt(info["url"])}) no longer works.`,
      );
    }
    if (!info["url"] || !pidAlive(pid)) {
      clearFinishedRuns();
    }
    const started = await startBoard();
    if (!started) {
      throw new (await import("../../lib/errors.ts")).Refused("the board could not start");
    }
    console.log(started.url);
  } finally {
    closeSync(fd);
  }
}

/** Stop this project's board. It signals only the process watch.json recorded, and only while that process is still this board. */
export async function cmdStop(quiet = false): Promise<void> {
  const info = readWatch();
  const pid = Number(info["pid"]);
  const noBoard = (): void => {
    if (!quiet) {
      console.log("no board running");
    }
  };
  if (!Object.keys(info).length) {
    noBoard();
    return;
  }
  const command = pidAlive(pid) ? commandOf(pid) : "";
  if (!((await listening(Number(info["port"] ?? 0))) && command.includes(BOARD_BIN))) {
    rmSync(join(state, WATCH_FILE), { force: true });
    noBoard();
    return;
  }
  terminate(pid);
  for (let attempt = 0; attempt < STOP_ATTEMPTS && pidAlive(pid); attempt++) {
    await Bun.sleep(STOP_POLL_MS);
  }
  if (!quiet) {
    console.log(`stopped board ${pid}`);
  }
}

function shutDown(): void {
  const run = join(JOB_STATE, "run");
  try {
    for (const file of readdirSync(run).filter(
      (name) => name.startsWith(`${process.pid}-`) && name.endsWith(".json"),
    )) {
      try {
        const info: unknown = JSON.parse(readFileSync(join(run, file), "utf8"));
        if (isObj(info) && alive(Number(info["pgid"]), Number(info["start"]))) {
          killGroup(Number(info["pgid"]));
        }
      } catch (err) {
        console.log(`lifecycle: cannot stop agent from ${file}`, err);
      }
    }
  } catch (err) {
    console.log("lifecycle: cannot read run directory", err);
  }
  process.exit(EXIT.ok);
}

/** Run the board in the foreground. The chat key is the one secret that authorises the chat's board buttons. */
export async function cmdWatch(port: string): Promise<void> {
  rebuildDashboard();
  secrets.session = token(TOKEN_BYTES);
  secrets.code = token(CODE_BYTES);
  chatKey.value = token(TOKEN_BYTES);
  mkdirSync(JOB_STATE, { recursive: true });
  writePrivate(join(JOB_STATE, HASH_FILE), `${sha(token(TOKEN_BYTES))}\n`);
  writePrivate(join(JOB_STATE, CHAT_HASH_FILE), `${sha(chatKey.value)}\n`);
  const ctx = { port: 0, shutdown: shutDown, stale, startBoard };
  const serve = (candidate: number) =>
    Bun.serve({
      hostname: "127.0.0.1",
      port: candidate,
      idleTimeout: MAX_IDLE_TIMEOUT_SECONDS,
      fetch: handler(ctx),
    });
  let srv: ReturnType<typeof serve> | undefined;
  if (port === "auto") {
    for (let candidate = FIRST_PORT; candidate < FIRST_PORT + PORT_TRIES && !srv; candidate++) {
      try {
        srv = serve(candidate);
      } catch (err) {
        console.error(`lifecycle: port ${candidate} unavailable`, err);
      }
    }
  } else {
    srv = serve(Number(port));
  }
  if (!srv) {
    throw new (await import("../../lib/errors.ts")).Refused(
      `no free port from ${FIRST_PORT} to ${FIRST_PORT + PORT_TRIES - 1}`,
    );
  }
  ctx.port = srv.port ?? 0;
  audit("watch", "", `port ${ctx.port}`);
  console.log(`watch: 127.0.0.1:${ctx.port}/?c=${secrets.code}`);
  const limit = Number(process.env["ALPHONSE_BOARD_IDLE"] ?? IDLE_EXIT);
  if (!(limit <= 0)) {
    setInterval(
      () => {
        if (Date.now() - lastRequest.at >= limit * MS_PER_SECOND) {
          audit("watch", "", `stopped: no request for ${limit} seconds`);
          shutDown();
        }
      },
      Math.min((limit / IDLE_CHECKS_PER_LIMIT) * MS_PER_SECOND, MAX_IDLE_CHECK_MS),
    );
  }
  void exitWhenOrphaned(ROOT, shutDown);
}
