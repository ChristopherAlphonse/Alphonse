import { spawnSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { TOKEN_FILE_MODE } from "./config.ts";

/** Created owner-only, so a secret is never readable by others between the write and a chmod. The chmod tightens a file that already existed. */
export function writePrivate(path: string, contents: string): void {
  writeFileSync(path, contents, { mode: TOKEN_FILE_MODE });
  chmodSync(path, TOKEN_FILE_MODE);
}

// Mandatory integrity labels: High is an elevated administrator token, System is a service account.
const ELEVATED_LABELS = ["S-1-16-12288", "S-1-16-16384"];

export const elevatedFrom = (whoamiGroups: string): boolean =>
  ELEVATED_LABELS.some((label) => whoamiGroups.includes(label));

// By full path: under Git Bash a bare `whoami` resolves to GNU coreutils, which rejects /groups.
export const windowsWhoami = (): string =>
  `${process.env["SystemRoot"] ?? "C:\\Windows"}\\System32\\whoami.exe`;

/** Root on Unix; a High or System integrity token on Windows. Fails closed: an unreadable token counts as elevated. */
export function runsElevated(platform = process.platform): boolean {
  if (platform === "win32") {
    const run = spawnSync(windowsWhoami(), ["/groups"], { encoding: "utf8" });
    return run.status !== 0 || !run.stdout.includes("S-1-16-") || elevatedFrom(run.stdout);
  }
  return process.getuid?.() === 0;
}

// The bridge drives the user's browser; with admin rights a bug or a hijacked agent would reach the whole machine.
export function refuseElevated(): void {
  if (runsElevated()) {
    throw new Error(
      "refusing to run the browser bridge as administrator or root; run it from a normal user shell",
    );
  }
}

export const sleep = (ms: number): Promise<void> => Bun.sleep(ms);

const reason = (error: unknown): string => (error instanceof Error ? error.message : text(error));

export const logFailure =
  (what: string) =>
  (error: unknown): null => {
    console.log(`${what}: ${reason(error)}`);
    return null;
  };

export type Params = Record<string, unknown>;

export const record = (value: unknown): Params =>
  typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value)) : {};

export const field = (source: Params, key: string): unknown => source[key];

export function text(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    return String(value);
  }
  return value === undefined ? "" : JSON.stringify(value);
}
