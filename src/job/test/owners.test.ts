import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exeName, exitWhenOrphaned, registerOwner } from ".././owners.ts";

const POLL_SECONDS = "0.02";
const GRACE_SECONDS = "0.05";
const SETTLE_MS = 300;
const DEAD_OWNER = { pid: 999_999, start: "Thu Dec 17 02:13:26 2026", harness: "claude" };

const ENV_KEYS = ["ALPHONSE_OWNER_POLL", "ALPHONSE_OWNER_GRACE", "ALPHONSE_OWNER_PID"];
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

const root = mkdtempSync(join(tmpdir(), "alphonse-owners-"));
const state = join(root, ".planning", "alphonse");
const ownersFile = join(state, "owners.json");

beforeEach(() => {
  process.env["ALPHONSE_OWNER_POLL"] = POLL_SECONDS;
  process.env["ALPHONSE_OWNER_GRACE"] = GRACE_SECONDS;
  process.env["ALPHONSE_OWNER_PID"] = String(process.pid);
  mkdirSync(state, { recursive: true });
  writeFileSync(ownersFile, JSON.stringify([DEAD_OWNER]));
});
afterEach(() => {
  for (const key of ENV_KEYS) {
    const saved = savedEnv[key];
    if (saved === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = saved;
    }
  }
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

async function exitsWithin(ms: number): Promise<boolean> {
  let exited = false;
  void exitWhenOrphaned(root, () => {
    exited = true;
  });
  await Bun.sleep(ms);
  return exited;
}

test("exeName strips folders, quotes and .exe", () => {
  expect(exeName("/usr/local/bin/claude --flag")).toBe("claude");
  expect(exeName('"C:\\Program Files\\kiro.exe" chat')).toBe("kiro");
  expect(exeName("")).toBe("");
});

test("only stale owners on record means the watcher shuts down", async () => {
  expect(await exitsWithin(SETTLE_MS)).toBe(true);
});

test("registering first replaces stale owners, so a live process keeps running", async () => {
  registerOwner(root);
  const owners: unknown = JSON.parse(readFileSync(ownersFile, "utf8"));
  expect(owners).toEqual([expect.objectContaining({ pid: process.pid })]);
  expect(await exitsWithin(SETTLE_MS)).toBe(false);
});
