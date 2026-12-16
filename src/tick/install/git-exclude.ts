import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { EXIT } from "../../lib/errors.ts";
import { ROOT } from "../core/env.ts";
import { readText, realpathOfExistingPrefix } from "./fs-util.ts";

const LAST = -1;

function git(args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd: ROOT });
  return result.exitCode === EXIT.ok ? result.stdout.toString().trim() : "";
}

export function excludeFromGit(rels: string[]): void {
  const top = git(["rev-parse", "--show-toplevel"]);
  const excludeRel = git(["rev-parse", "--git-path", "info/exclude"]);
  if (!(top && excludeRel)) {
    return;
  }
  const excludePath = resolve(ROOT, excludeRel);
  const have = (readText(excludePath) ?? "").split("\n");
  if (have.at(LAST) === "") {
    have.pop();
  }
  const add = rels
    .map(
      (rel) =>
        `/${relative(realpathOfExistingPrefix(top), realpathOfExistingPrefix(resolve(ROOT, rel)))}`,
    )
    .filter((path) => !have.includes(path));
  if (add.length) {
    mkdirSync(dirname(excludePath), { recursive: true });
    writeFileSync(excludePath, `${[...have, ...add].join("\n")}\n`);
  }
}
