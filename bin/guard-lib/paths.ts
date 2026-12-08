import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { block } from "./block.ts";
import { anyMatch, pathGlob } from "./glob.ts";
import type { Args, Rules } from "./rules.ts";

const PATH_KEYS = ["path", "file_path", "filePath", "notebook_path"];
const PATCH_FILE = /^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (?<file>.+)$/gm; // a move writes its destination too

/** os.path.realpath: resolve symlinks as far as the path exists, keep the rest as written. */
function realpath(path: string): string {
  let head = resolve(path);
  let tail = "";
  while (!existsSync(head) && dirname(head) !== head) {
    tail = join(basename(head), tail);
    head = dirname(head);
  }
  const real = existsSync(head) ? realpathSync(head) : head;
  return tail ? join(real, tail) : real;
}

export function checkWrite(rules: Rules, cwd: string, raw: string) {
  const expanded = raw === "~" || raw.startsWith("~/") ? `${homedir()}${raw.slice(1)}` : raw;
  const path = realpath(resolve(cwd, expanded)).split(sep).join("/"); // the globs use /
  if (anyMatch(rules.no_write, path, pathGlob)) {
    block(`writing ${path}`);
  }
  if (rules.write_only.length && !anyMatch(rules.write_only, path, pathGlob)) {
    block(`writing ${path}, which is outside the places this agent may write`);
  }
}

export function checkWrites(rules: Rules, cwd: string, args: Args) {
  const paths = PATH_KEYS.map((key) => args[key]).filter(
    (value): value is string => typeof value === "string",
  );
  const patch = args["patchText"];
  if (typeof patch === "string") {
    for (const match of patch.matchAll(PATCH_FILE)) {
      const file = match.groups?.["file"];
      if (file !== undefined) {
        paths.push(file);
      }
    }
  }
  if (!paths.length) {
    block("a write whose target file it cannot see");
  }
  for (const raw of paths) {
    checkWrite(rules, cwd, raw);
  }
}
