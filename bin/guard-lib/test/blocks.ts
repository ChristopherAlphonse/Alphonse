import * as fs from "node:fs";
import { spyOn } from "bun:test";

/** Runs `fn` and returns the reason `block` gave, or null if it did not block. Stderr stays quiet. */
export function blockReason(fn: () => void): string | null {
  const written: string[] = [];
  const write = spyOn(fs, "writeSync").mockImplementation((_fd, data) => {
    written.push(typeof data === "string" ? data : "");
    return 0;
  });
  const exit = spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`exit ${String(code)}`);
  });
  try {
    fn();
    return null;
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "exit 2") {
      throw error;
    }
    return written.join("");
  } finally {
    write.mockRestore();
    exit.mockRestore();
  }
}
