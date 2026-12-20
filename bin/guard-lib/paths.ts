import { homedir } from "node:os";
import { resolve, sep } from "node:path";
import { block } from "./block.ts";
import { anyMatch, pathGlob } from "./glob.ts";
import { checkPeerPath, realpathOfExistingPrefix } from "./peers.ts";
import type { Args, Rules } from "./rules.ts";

const PATH_KEY = "path";

const asGlobPath = (path: string) => path.split(sep).join("/");

export function checkWrite(rules: Rules, cwd: string, raw: string) {
  const expanded =
    raw === "~" || raw.startsWith("~/") ? `${homedir()}${raw.slice("~".length)}` : raw;
  const path = asGlobPath(realpathOfExistingPrefix(resolve(cwd, expanded)));
  checkPeerPath(cwd, raw);
  if (anyMatch(rules.no_write, path, pathGlob)) {
    block(`writing ${path}`);
  }
  const isOutsideWriteOnly =
    rules.write_only.length > 0 && !anyMatch(rules.write_only, path, pathGlob);
  if (isOutsideWriteOnly) {
    block(`writing ${path}, which is outside the places this agent may write`);
  }
}

export function checkWrites(rules: Rules, cwd: string, args: Args) {
  const path = args[PATH_KEY];
  if (typeof path !== "string") {
    block("a write whose target file it cannot see");
  }
  checkWrite(rules, cwd, path);
}
