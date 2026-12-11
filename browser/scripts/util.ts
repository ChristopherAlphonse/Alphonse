import { chmodSync, writeFileSync } from "node:fs";
import { TOKEN_FILE_MODE } from "./config.ts";

/** Created owner-only, so a secret is never readable by others between the write and a chmod. The chmod tightens a file that already existed. */
export function writePrivate(path: string, contents: string): void {
  writeFileSync(path, contents, { mode: TOKEN_FILE_MODE });
  chmodSync(path, TOKEN_FILE_MODE);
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
