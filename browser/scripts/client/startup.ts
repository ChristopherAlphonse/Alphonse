import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  BRIDGE_PIDFILE,
  BRIDGE_START_POLLS,
  BRIDGE_START_POLL_MS,
  PROTOCOL_VERSION,
  STATE_DIR,
} from "../shared/config.ts";
import { bridgeReady, forgetToken } from "./client.ts";
import { refuseElevated, sleep } from "../shared/util.ts";

const isAlive = (pidFile: string): boolean => {
  try {
    process.kill(Number(readFileSync(pidFile, "utf8")), 0);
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
  // Only a process that answered as a bridge is ours to kill: a stale pidfile may name an unrelated process.
  if (status) {
    process.kill(Number(readFileSync(BRIDGE_PIDFILE, "utf8")));
  }
  startInBackground("bridge");
  for (let poll = 0; poll < BRIDGE_START_POLLS; poll++) {
    forgetToken();
    if ((await bridgeReady())?.version === PROTOCOL_VERSION) {
      return;
    }
    await sleep(BRIDGE_START_POLL_MS);
  }
  throw new Error("the bridge did not start");
}

export function offerExtensionSetup(): string {
  const folder = resolve(import.meta.dir, "../../extension");
  if (process.platform === "darwin") {
    spawn("open", ["-a", "Google Chrome", `${"chrome:"}//extensions`], { stdio: "ignore" }).unref();
    spawn("pbcopy").stdin.end(folder);
  }
  return `bridge up, but the extension is NOT connected. In your Chrome: turn on Developer mode, Load unpacked, choose ${folder} (copied to the clipboard on macOS; opened the extensions page for you). Do this once.`;
}
