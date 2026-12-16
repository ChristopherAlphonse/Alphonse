import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { need } from "../../lib/errors.ts";
import { locked } from "../../lib/lock.ts";
import { registerOwner } from "../owners.ts";
import { CHAT_HASH_FILE, ROOT, SKILL_DIR, STATE, config, isHuman } from "../state.ts";

const WATCHER_TIMEOUT_MS = 20_000;

export const serialized = <Result>(fn: () => Result): Result => locked(STATE, fn);

export const humanOnly = (): void => need(isHuman(), "this is a human action, use the board");

/** True only when ALPHONSE_CHAT_KEY, which the board hands to its own chat turns, hashes to the file the board wrote. */
export function fromChatBar(): boolean {
  let want: string;
  try {
    want = readFileSync(join(STATE, CHAT_HASH_FILE), "utf8").trim();
  } catch {
    return false;
  }
  const got = createHash("sha256")
    .update(process.env["ALPHONSE_CHAT_KEY"] ?? "")
    .digest("hex");
  return (
    Boolean(want) &&
    want.length === got.length &&
    timingSafeEqual(Buffer.from(got), Buffer.from(want))
  );
}

export function ensureWatcher(): string | null {
  if (process.env["ALPHONSE_NO_WATCH"] === "1" || config()["auto_watch"] === false) {
    return null;
  }
  registerOwner(ROOT);
  const res = Bun.spawnSync([process.execPath, join(SKILL_DIR, "bin", "board.ts"), "ensure"], {
    cwd: ROOT,
    env: { ...process.env, ALPHONSE_ROOT: ROOT },
    timeout: WATCHER_TIMEOUT_MS,
  });
  const err = res.stderr.toString().trimEnd();
  if (err) {
    console.error(err);
  }
  return res.stdout.toString().trim() || null;
}

export function stopHint(): string {
  const script = join(SKILL_DIR, "bin", "alphonse-stop");
  const found = Bun.which("alphonse-stop");
  let same = false;
  try {
    same =
      Boolean(found) &&
      Bun.spawnSync(["realpath", found ?? ""])
        .stdout.toString()
        .trim() === Bun.spawnSync(["realpath", script]).stdout.toString().trim();
  } catch {
    same = false;
  }
  return same ? "alphonse-stop" : script;
}

export function announceBoard(): void {
  const url = ensureWatcher();
  if (url) {
    console.error(`board: ${url}`);
    console.error(`stop it: ${stopHint()}`);
  }
}
