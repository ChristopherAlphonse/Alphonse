import { closeSync, constants, openSync, writeFileSync } from "node:fs";

const DEFAULT_MODE = 0o666;
const OPEN_FLAGS = {
  append: constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND,
  replace: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC,
} as const;

/** Keep what the file holds and add to its end, or empty it first. */
export type WriteMode = keyof typeof OPEN_FLAGS;

/**
 * Opens a file in the job state folder for writing, and fails when its name is a symbolic link.
 * Agents can write that folder, so without this a link left there would send what Alphonse writes
 * to any file the user can write.
 *
 * @throws an `ELOOP` error when `path` is a symbolic link.
 */
export const openPlain = (path: string, how: WriteMode, mode = DEFAULT_MODE): number =>
  openSync(path, OPEN_FLAGS[how] | constants.O_NOFOLLOW, mode);

function writePlain(path: string, text: string | Uint8Array, how: WriteMode, mode?: number): void {
  const fd = openPlain(path, how, mode);
  try {
    writeFileSync(fd, text);
  } finally {
    closeSync(fd);
  }
}

/** `writeFileSync` for the job state folder. See {@link openPlain}. */
export const replaceFile = (path: string, text: string | Uint8Array, mode?: number): void =>
  writePlain(path, text, "replace", mode);

/** `appendFileSync` for the job state folder. See {@link openPlain}. */
export const appendToFile = (path: string, text: string | Uint8Array, mode?: number): void =>
  writePlain(path, text, "append", mode);
