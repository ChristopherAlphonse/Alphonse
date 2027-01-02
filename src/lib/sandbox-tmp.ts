import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { need } from "./errors.ts";

const PROJECT_HASH_CHARS = 12;
const OWNER_ONLY = 0o700;

/**
 * The folder that holds one project's sandbox temp folders. It sits outside the project on purpose:
 * `srt` refuses writes to `.git/hooks` anywhere under the folder a command starts in, so `git init`
 * in a temp folder inside the project leaves half a repository, and git then walks up and uses the
 * project's own.
 */
export function sandboxTmpRoot(project: string): string {
  const hash = createHash("sha256").update(project).digest("hex").slice(0, PROJECT_HASH_CHARS);
  return join(realpathSync(tmpdir()), `alphonse-${hash}`);
}

/**
 * Makes `folder` inside {@link sandboxTmpRoot} and returns it.
 *
 * @throws {Refused} when another user already made the project's folder in a shared temp folder, or
 * put a link in its place.
 */
export function makeSandboxTmp(project: string, folder: string): string {
  const root = sandboxTmpRoot(project);
  mkdirSync(root, { recursive: true, mode: OWNER_ONLY });
  const found = lstatSync(root);
  const isOurs = found.isDirectory() && (!process.getuid || found.uid === process.getuid());
  need(isOurs, `${root} is not a folder you own, so the sandbox cannot use it`);
  const path = join(root, folder);
  mkdirSync(path, { recursive: true, mode: OWNER_ONLY });
  return path;
}
