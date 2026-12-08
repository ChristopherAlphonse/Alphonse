// Starting, finding and stopping the board process. Ported from bin/board (Phase 5).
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
import { commandOf, alive, killGroup, pidAlive, terminate } from "../lib/compat.ts";
import { EXIT } from "../lib/errors.ts";
import { pyDumps, writePrivate } from "../lib/json.ts";
import { flock } from "../lib/lock.ts";
import { exitWhenOrphaned } from "../job/owners.ts";
import {
  CHAT_HASH_FILE,
  HASH_FILE,
  ROOT,
  SKILL_DIR,
  STATE as JOB_STATE,
  audit,
} from "../job/state.ts";
import { type Obj, isObj, txt } from "../lib/value.ts";
import { chatKey } from "./engines.ts";
import { handler, lastRequest, rebuildDashboard, secrets, token } from "./server.ts";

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
    .filter((f) => !f.endsWith(".test.ts"))
    .toSorted()
    .map((f) => join(SKILL_DIR, "src", f)),
];
const fingerprint = (): number[][] =>
  sources().map((p) => [Number(statSync(p, { bigint: true }).mtimeNs), statSync(p).size]);
const startedAs = JSON.stringify(fingerprint());

export function stale(): boolean {
  try {
    return JSON.stringify(fingerprint()) !== startedAs;
  } catch {
    return true;
  }
}

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

function listening(port: number): Promise<boolean> {
  return new Promise((done) => {
    const s = connect({ host: "127.0.0.1", port, timeout: 300 });
    s.on("connect", () => {
      s.destroy();
      done(true);
    });
    s.on("error", () => done(false));
    s.on("timeout", () => {
      s.destroy();
      done(false);
    });
  });
}

function readWatch(): Obj {
  try {
    const v: unknown = JSON.parse(readFileSync(join(state, WATCH_FILE), "utf8"));
    return isObj(v) ? v : {};
  } catch {
    return {};
  }
}

/** Start a board that outlives this process. Returns [pid, port, url], or null when it did not come up in time. */
export async function startBoard(): Promise<[number, number, string] | null> {
  const child = spawn(process.execPath, [OWN[0] ?? "", "watch", "auto"], {
    cwd: ROOT,
    env: { ...process.env, ALPHONSE_ROOT: ROOT },
    detached: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const line = await new Promise<string>((done) => {
    let buf = "";
    const timer = setTimeout(() => done(""), 10_000);
    child.stdout.on("data", (d: Buffer) => {
      buf += d.toString();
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
  const m = /^watch: (127\.0\.0\.1:(\d+)\/\?c=\S+)/.exec(line);
  child.stdout.destroy();
  if (!m || !child.pid) {
    child.kill();
    return null;
  }
  child.unref();
  writePrivate(
    join(state, WATCH_FILE),
    pyDumps({ pid: child.pid, port: Number(m[2]), url: m[1] ?? "", fingerprint: fingerprint() }),
  );
  return [child.pid, Number(m[2]), m[1] ?? ""];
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
    const started = await startBoard();
    if (!started) {
      throw new (await import("../lib/errors.ts")).Refused("the board could not start");
    }
    console.log(started[2]);
  } finally {
    closeSync(fd);
  }
}

/** Stop this project's board. It signals only the process watch.json recorded, and only while that process is still this board. */
export async function cmdStop(quiet = false): Promise<void> {
  const info = readWatch();
  const pid = Number(info["pid"]);
  if (!Object.keys(info).length) {
    return quiet ? undefined : console.log("no board running");
  }
  const command = pidAlive(pid) ? commandOf(pid) : "";
  if (!((await listening(Number(info["port"] ?? 0))) && command.includes(BOARD_BIN))) {
    rmSync(join(state, WATCH_FILE), { force: true });
    return quiet ? undefined : console.log("no board running");
  }
  terminate(pid);
  for (let i = 0; i < 30 && pidAlive(pid); i++) {
    await Bun.sleep(100);
  }
  if (!quiet) {
    console.log(`stopped board ${pid}`);
  }
}

/** Stop serving and take down any chat agent this board started. Its records are named <board pid>-<agent pid>.json. */
function shutDown(): void {
  const run = join(JOB_STATE, "run");
  try {
    for (const f of readdirSync(run).filter(
      (n) => n.startsWith(`${process.pid}-`) && n.endsWith(".json"),
    )) {
      try {
        const info: unknown = JSON.parse(readFileSync(join(run, f), "utf8"));
        if (isObj(info) && alive(Number(info["pgid"]), Number(info["start"]))) {
          killGroup(Number(info["pgid"]));
        }
      } catch (err) {
        console.log(`lifecycle: cannot stop agent from ${f}`, err);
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
  secrets.session = token(32);
  secrets.code = token(24);
  chatKey.value = token(32);
  mkdirSync(JOB_STATE, { recursive: true });
  writePrivate(join(JOB_STATE, HASH_FILE), `${sha(token(32))}\n`);
  writePrivate(join(JOB_STATE, CHAT_HASH_FILE), `${sha(chatKey.value)}\n`);
  const ctx = { port: 0, shutdown: shutDown, stale, startBoard };
  const serve = (p: number) =>
    Bun.serve({ hostname: "127.0.0.1", port: p, idleTimeout: 255, fetch: handler(ctx) });
  let srv: ReturnType<typeof serve> | undefined;
  if (port === "auto") {
    for (let p = FIRST_PORT; p < FIRST_PORT + PORT_TRIES && !srv; p++) {
      try {
        srv = serve(p);
      } catch (err) {
        console.log(`lifecycle: port ${p} unavailable`, err);
      }
    }
  } else {
    srv = serve(Number(port));
  }
  if (!srv) {
    throw new (await import("../lib/errors.ts")).Refused(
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
        if (Date.now() - lastRequest.at >= limit * 1000) {
          audit("watch", "", `stopped: no request for ${limit} seconds`);
          shutDown();
        }
      },
      Math.min((limit / 4) * 1000, 5000),
    );
  }
  void exitWhenOrphaned(ROOT, shutDown);
}
