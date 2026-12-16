import { spawnSync } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { TOKEN_FILE_MODE } from "./config.ts";

export function writePrivate(path: string, contents: string): void {
  writeFileSync(path, contents, { mode: TOKEN_FILE_MODE });
  chmodSync(path, TOKEN_FILE_MODE);
}

const ELEVATED_LABELS = ["S-1-16-12288", "S-1-16-16384"];

export const elevatedFrom = (whoamiGroups: string): boolean =>
  ELEVATED_LABELS.some((label) => whoamiGroups.includes(label));

const windowsWhoami = (): string =>
  `${process.env["SystemRoot"] ?? "C:\\Windows"}\\System32\\whoami.exe`;

export function runsElevated(platform = process.platform): boolean {
  if (platform === "win32") {
    const run = spawnSync(windowsWhoami(), ["/groups"], { encoding: "utf8" });
    const whoamiUnreadable = run.status !== 0 || !run.stdout.includes("S-1-16-");
    return whoamiUnreadable || elevatedFrom(run.stdout);
  }
  return process.getuid?.() === 0;
}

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
