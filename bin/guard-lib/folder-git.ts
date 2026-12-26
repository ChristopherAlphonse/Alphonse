import { basename } from "node:path";
import { words } from "./shell.ts";

/** The git commands an agent may run in another folder with `git -C <dir>`. Each one only reads. */
export const FOLDER_READS = [
  "status",
  "diff",
  "log",
  "show",
  "blame",
  "merge-base",
  "rev-parse",
  "ls-files",
  "branch --show-current",
];

/** What every rule about `git -C` starts with. */
export const FOLDER_RULE = "git -C ";
const FOLDER_GIT = /^(?<git>\S+\s+)-C\s+(?:"[^"$`\\]*"|'[^']*'|[^\s"'$`\\]+)\s+(?<rest>.+)$/s;

/** Whether a command is git with `-C` as its first option. */
export function isFolderGit(segment: string): boolean {
  const [command = "", option] = words(segment);
  return basename(command) === "git" && option === "-C";
}

/**
 * The same command without its `-C <dir>`, so the rules for plain git can judge it, or null when it
 * is not one of {@link FOLDER_READS} or its folder cannot be read from the text.
 */
export function plainFolderRead(segment: string): string | null {
  const { git = "", rest = "" } = FOLDER_GIT.exec(segment)?.groups ?? {};
  const isRead = FOLDER_READS.some((read) => rest === read || rest.startsWith(`${read} `));
  const isOnlyShowingBranch = !rest.startsWith("branch") || FOLDER_READS.includes(rest);
  return isRead && isOnlyShowingBranch ? `${git}${rest}` : null;
}
