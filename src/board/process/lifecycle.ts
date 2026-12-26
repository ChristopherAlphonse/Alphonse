import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { openPlain } from "../../lib/plain-file.ts";
import { connect } from "node:net";
import { join } from "node:path";
import { ProcessGone, alive, commandOf, killGroup, pidAlive, terminate } from "../../lib/compat.ts";
import { EXIT, Refused } from "../../lib/errors.ts";
import { formatJson, writePrivate } from "../../lib/json.ts";
import { flock } from "../../lib/lock.ts";
import { exitWhenOrphaned, registerOwner } from "../../job/owners.ts";
import { startForwarding } from "../../job/audit-forward.ts";
import { startSession } from "../../job/sessions.ts";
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

const state = join(ROOT, ".planning", "alphonse-board");
const WATCH_FILE = "watch.json";
export const FIRST_PORT = 8766;
const PORT_TRIES = 11;
const LAST_PORT = FIRST_PORT + PORT_TRIES - 1;
const IDLE_EXIT_SECONDS = 1800;
const OWN = [join(SKILL_DIR, "bin", "board.ts"), join(SKILL_DIR, "bin", "job.ts")];
const BOARD_BIN = join(SKILL_DIR, "bin", "board");

const boardCodeFiles = (): string[] => [
  ...OWN,
  ...[...new Bun.Glob("**/*.ts").scanSync(join(SKILL_DIR, "src"))]
    .filter((file) => !file.endsWith(".test.ts"))
    .toSorted()
    .map((file) => join(SKILL_DIR, "src", file)),
];
const fingerprint = (): number[][] =>
  boardCodeFiles().map((path) => [
    Number(statSync(path, { bigint: true }).mtimeNs),
    statSync(path).size,
  ]);
const startedAs = JSON.stringify(fingerprint());

function stale(): boolean {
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

function readWatch(watchFile: string = join(state, WATCH_FILE)): Obj {
  try {
    const parsed: unknown = JSON.parse(readFileSync(watchFile, "utf8"));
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

async function startBoard(): Promise<BoardStart | null> {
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
  const started = {
    pid: child.pid,
    port: Number(match.groups?.["port"]),
    url: match.groups?.["url"] ?? "",
  };
  writePrivate(join(state, WATCH_FILE), formatJson({ ...started, fingerprint: fingerprint() }));
  return started;
}

export async function cmdEnsure(): Promise<void> {
  mkdirSync(state, { recursive: true });
  const lockPath = join(state, "watch.lock");
  const fd = openPlain(lockPath, "replace");
  try {
    flock(fd, lockPath);
    const info = readWatch();
    const pid = Number(info["pid"]);
    const isRunning = info["url"] && pidAlive(pid) && (await listening(Number(info["port"] ?? 0)));
    if (isRunning) {
      const isCurrent =
        JSON.stringify(info["fingerprint"] ?? fingerprint()) === JSON.stringify(fingerprint());
      if (isCurrent) {
        console.log(txt(info["url"]));
        return;
      }
      await stopBoard();
      console.error(
        `board replaced: its code changed since it started. The old link (${txt(info["url"])}) no longer works.`,
      );
    }
    const hadNoLiveBoard = !info["url"] || !pidAlive(pid);
    if (hadNoLiveBoard) {
      startSession();
    }
    const started = await startBoard();
    if (!started) {
      throw new Refused("the board could not start");
    }
    console.log(started.url);
  } finally {
    closeSync(fd);
  }
}

/** What {@link stopBoard} found: no board of ours behind the watch file, or one it stopped. */
export type StopBoardResult = { status: "not-running" } | { status: "stopped"; pid: number };

/**
 * Stops the board recorded in `watchFile` and waits until its process has exited.
 *
 * Signals the recorded pid only while it listens on the recorded port and runs `bin/board`;
 * otherwise it treats the record as stale and removes the file.
 *
 * @throws Refused when the board is still running once the wait is over.
 */
export async function stopBoard(
  watchFile: string = join(state, WATCH_FILE),
): Promise<StopBoardResult> {
  const info = readWatch(watchFile);
  const pid = Number(info["pid"]);
  if (!Object.keys(info).length) {
    return { status: "not-running" };
  }
  const command = pidAlive(pid) ? commandOf(pid) : "";
  const isThisBoard = (await listening(Number(info["port"] ?? 0))) && command.includes(BOARD_BIN);
  if (!isThisBoard) {
    rmSync(watchFile, { force: true });
    return { status: "not-running" };
  }
  try {
    terminate(pid);
  } catch (error) {
    if (!(error instanceof ProcessGone)) {
      throw error;
    }
  }
  for (let attempt = 0; attempt < STOP_ATTEMPTS; attempt++) {
    if (!pidAlive(pid)) {
      return { status: "stopped", pid };
    }
    await Bun.sleep(STOP_POLL_MS);
  }
  throw new Refused(`the board (pid ${pid}) did not stop`);
}

export async function cmdStop(): Promise<void> {
  const result = await stopBoard();
  console.log(result.status === "stopped" ? `stopped board ${result.pid}` : "no board running");
}

function runFiles(run: string): string[] {
  try {
    return readdirSync(run);
  } catch (err) {
    const isMissing = err instanceof Error && "code" in err && err.code === "ENOENT";
    if (isMissing) {
      return [];
    }
    throw err;
  }
}

function shutDown(): void {
  const run = join(JOB_STATE, "run");
  try {
    for (const file of runFiles(run).filter(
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

export function cmdWatch(port: string): void {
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
    for (let candidate = FIRST_PORT; candidate <= LAST_PORT && !srv; candidate++) {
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
    throw new Refused(`no free port from ${FIRST_PORT} to ${LAST_PORT}`);
  }
  ctx.port = srv.port ?? 0;
  audit("watch", "", `port ${ctx.port}`);
  console.log(`watch: 127.0.0.1:${ctx.port}/?c=${secrets.code}`);
  const limit = Number(process.env["ALPHONSE_BOARD_IDLE"] ?? IDLE_EXIT_SECONDS);
  const isIdleExitOn = !(limit <= 0);
  if (isIdleExitOn) {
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
  startForwarding();
  registerOwner(ROOT);
  void exitWhenOrphaned(ROOT, shutDown);
}
