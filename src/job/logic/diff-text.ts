import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git, gitFiles } from "../repo/repo.ts";

const LITERAL_PATHS = { ...process.env, GIT_LITERAL_PATHSPECS: "1" };
const PATCH_FILE = /^diff --git a\/(?<path>.+) b\//;

/** One file's changed text: each entry is the added or removed side of one diff hunk. */
export type ChangedText = { path: string; added: string[]; removed: string[] };

/** The changed files `keep` accepts, split into those git tracks and the new ones it does not. */
export function splitChanged(
  cwd: string,
  base: string,
  keep: (path: string) => boolean,
): { tracked: string[]; fresh: string[] } {
  return {
    tracked: gitFiles(["diff", "--name-only", "--no-renames", "-z", base], cwd).filter(keep),
    fresh: gitFiles(["ls-files", "--others", "--exclude-standard", "-z"], cwd).filter(keep),
  };
}

/** Runs `git diff <args>` on exactly these paths; no paths gives an empty diff, not the whole tree. */
export const diffOf = (cwd: string, base: string, paths: string[], args: string[]): string =>
  paths.length
    ? git(
        ["-c", "core.quotePath=false", "diff", "--no-renames", ...args, base, "--", ...paths],
        cwd,
        LITERAL_PATHS,
      ).stdout
    : "";

/** Arguments for {@link diffOf} that give a patch with no context lines and fixed path prefixes. */
export const BARE_PATCH = ["--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", "-U0"];

/** The text of files git does not track yet, by path. */
export const readFresh = (cwd: string, paths: string[]): Record<string, string> =>
  Object.fromEntries(
    paths
      .filter((path) => existsSync(join(cwd, path)))
      .map((path) => [path, readFileSync(join(cwd, path), "utf8")]),
  );

/** The path a patch's `diff --git` line names, or null for any other line. */
export const patchPath = (line: string): string | null =>
  PATCH_FILE.exec(line)?.groups?.["path"] ?? null;

/** Splits a {@link BARE_PATCH} patch into each file's added and removed text, hunk by hunk. */
export function readChangedText(patch: string): ChangedText[] {
  const files: ChangedText[] = [];
  let added: string[] = [];
  let removed: string[] = [];
  let inHunk = false;
  const closeHunk = () => {
    const file = files.at(-1);
    if (added.length) {
      file?.added.push(added.join("\n"));
    }
    if (removed.length) {
      file?.removed.push(removed.join("\n"));
    }
    added = [];
    removed = [];
  };
  for (const line of patch.split("\n")) {
    const path = patchPath(line);
    if (path !== null) {
      closeHunk();
      files.push({ path, added: [], removed: [] });
      inHunk = false;
    } else if (line.startsWith("@@")) {
      closeHunk();
      inHunk = true;
    } else if (inHunk && line.startsWith("+")) {
      added.push(line.slice(1));
    } else if (inHunk && line.startsWith("-")) {
      removed.push(line.slice(1));
    }
  }
  closeHunk();
  return files;
}
