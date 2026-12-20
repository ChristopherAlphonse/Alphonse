import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import {
  BRIDGE_PIDFILE,
  BRIDGE_START_POLLS,
  BRIDGE_START_POLL_MS,
  EXTENSION_CONNECT_POLLS,
  EXTENSION_CONNECT_POLL_MS,
  PROTOCOL_VERSION,
  STATE_DIR,
} from "../shared/config.ts";
import { bridgeReady, forgetToken } from "./client.ts";
import { refuseElevated, sleep } from "../shared/util.ts";

const EXISTENCE_CHECK_SIGNAL = 0;

const isAlive = (pidFile: string): boolean => {
  try {
    process.kill(Number(readFileSync(pidFile, "utf8")), EXISTENCE_CHECK_SIGNAL);
    return true;
  } catch {
    return false;
  }
};

const startInBackground = (command: string) => {
  const [, scriptPath = ""] = process.argv;
  spawn(process.execPath, [scriptPath, command], {
    detached: true,
    stdio: "ignore",
    env: process.env,
  }).unref();
};

export async function ensureBridge(): Promise<void> {
  mkdirSync(STATE_DIR, { recursive: true });
  const status = isAlive(BRIDGE_PIDFILE) ? await bridgeReady() : null;
  if (status?.version === PROTOCOL_VERSION) {
    return;
  }
  refuseElevated();
  if (status) {
    process.kill(Number(readFileSync(BRIDGE_PIDFILE, "utf8")));
  }
  startInBackground("bridge");
  for (let poll = 0; poll < BRIDGE_START_POLLS; poll++) {
    forgetToken();
    if ((await bridgeReady())?.version === PROTOCOL_VERSION) {
      await pairedExtensionReconnected();
      return;
    }
    await sleep(BRIDGE_START_POLL_MS);
  }
  throw new Error("the bridge did not start");
}

async function pairedExtensionReconnected(): Promise<void> {
  for (let poll = 0; poll < EXTENSION_CONNECT_POLLS; poll++) {
    const status = await bridgeReady();
    const isSettled = !status?.keyId || status.ext;
    if (isSettled) {
      return;
    }
    await sleep(EXTENSION_CONNECT_POLL_MS);
  }
}

/**
 * What {@link stopBridge} found. `not-responding` means a live process holds the PID file but no
 * bridge answers on the port, so that process was left running.
 */
export type StopBridgeResult =
  | { status: "already-stopped" }
  | { status: "not-responding"; pid: number }
  | { status: "stopped"; pid: number };

/**
 * Stops the bridge this state folder recorded, and waits until its process has exited.
 *
 * Signals the PID file's process only while a bridge answers on the port with this folder's
 * token; when none answers it leaves that process and the PID file alone.
 *
 * @throws Error when the bridge is still running once the wait is over.
 */
export async function stopBridge(): Promise<StopBridgeResult> {
  if (!isAlive(BRIDGE_PIDFILE)) {
    rmSync(BRIDGE_PIDFILE, { force: true });
    return { status: "already-stopped" };
  }
  const pid = Number(readFileSync(BRIDGE_PIDFILE, "utf8"));
  if (!(await bridgeReady())) {
    return { status: "not-responding", pid };
  }
  process.kill(pid);
  for (let poll = 0; poll < BRIDGE_START_POLLS; poll++) {
    if (!isAlive(BRIDGE_PIDFILE)) {
      rmSync(BRIDGE_PIDFILE, { force: true });
      return { status: "stopped", pid };
    }
    await sleep(BRIDGE_START_POLL_MS);
  }
  throw new Error(`the bridge (pid ${pid}) did not stop`);
}

export function offerExtensionSetup(): string {
  const folder = resolve(import.meta.dir, "../../extension");
  if (process.platform === "darwin") {
    spawn("open", ["-a", "Google Chrome", `${"chrome:"}//extensions`], { stdio: "ignore" }).unref();
    spawn("pbcopy").stdin.end(folder);
  }
  return `bridge up, but the extension is NOT connected. In your Chrome: turn on Developer mode, Load unpacked, choose ${folder} (copied to the clipboard on macOS; opened the extensions page for you). Do this once.`;
}
