import { basename } from "node:path";
import { block } from "./block.ts";
import { words } from "./shell.ts";

type Unsafe = { short?: string; long?: string[]; words?: string[] };
const BRANCH_LONG = [
  "--delete",
  "--move",
  "--copy",
  "--force",
  "--set-upstream-to",
  "--unset-upstream",
  "--edit-description",
];
const UNSAFE_FLAGS: Record<string, Unsafe> = {
  find: {
    words: [
      "-delete",
      "-exec",
      "-execdir",
      "-ok",
      "-okdir",
      "-fprint",
      "-fprint0",
      "-fprintf",
      "-fls",
    ],
  },
  fd: { short: "xX", long: ["--exec", "--exec-batch"] },
  rg: { long: ["--pre"] },
  sort: { short: "o", long: ["--output"] },
  tree: { words: ["-o"] },
  bat: { long: ["--pager"] },
  date: { short: "s", long: ["--set"] },
  journalctl: {
    long: ["--vacuum-size", "--vacuum-time", "--vacuum-files", "--rotate", "--flush"],
  },
  sed: {
    short: "iefs",
    long: ["--in-place", "--expression", "--file", "--separate"],
  },
  "git diff": { long: ["--output"] },
  "git log": { long: ["--output"] },
  "git show": { long: ["--output"] },
  "git rm": { short: "rf", long: ["--force"] },
  "git branch": { short: "dDmMcCf", long: BRANCH_LONG },
  "git tag": {
    short: "dfsau",
    long: ["--delete", "--force", "--sign", "--annotate", "--local-user"],
  },
};
const GIT_RULE_NAME_WORDS = 2;
const MAX_UNIQ_FILES = 1;
const GIT_RM_BROAD_TARGET = /^(\.{1,2}|:.*)$|[*?[]/;
const SED_PRINT = /^[\w$]+,[\w$]+p$/; // the only sed script allowed: print a range, never `w`, `e`, `r` or `;`

export function checkFlags(segment: string) {
  const [firstWord, ...restWords] = words(segment);
  if (firstWord === undefined) {
    return;
  }
  const command = basename(firstWord);
  const commandWords = [command, ...restWords];
  const git = command === "git";
  const name = git ? commandWords.slice(0, GIT_RULE_NAME_WORDS).join(" ") : command;
  const spec = Object.hasOwn(UNSAFE_FLAGS, name) ? UNSAFE_FLAGS[name] : undefined;
  const args = git ? commandWords.slice(GIT_RULE_NAME_WORDS) : restWords;
  if (spec) {
    for (const arg of args) {
      const short =
        arg.startsWith("-") &&
        !arg.startsWith("--") &&
        arg
          .slice("-".length)
          .split("")
          .some((letter) => spec.short?.includes(letter));
      const long = (spec.long ?? []).some((flag) => arg === flag || arg.startsWith(`${flag}=`));
      if (short || long || spec.words?.includes(arg)) {
        block(`\`${segment}\` uses ${arg}, which writes, deletes or runs another program`);
      }
    }
  }
  const plain = args.filter((arg) => !arg.startsWith("-"));
  const [firstPlain = ""] = plain;
  if (name === "sed" && !SED_PRINT.test(firstPlain)) {
    block(`\`${segment}\`: sed may only print a line range, like sed -n '1,20p' FILE`);
  }
  if (name === "git rm" && plain.some((arg) => GIT_RM_BROAD_TARGET.test(arg))) {
    block(`\`${segment}\`: git rm takes named files, not a directory, glob or pathspec`);
  }
  if (name === "uniq" && plain.length > MAX_UNIQ_FILES) {
    block(`\`${segment}\`: a second file for uniq is written`);
  }
}
