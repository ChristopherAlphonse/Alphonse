import { spawnSync } from "node:child_process";
import { block } from "./block.ts";
import { words } from "./shell.ts";

const gitOut = (cwd: string, ...args: string[]) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
};

function trunks(cwd: string): string[] {
  const head = gitOut(
    cwd,
    "symbolic-ref",
    "--short",
    "refs/remotes/origin/HEAD",
  ).replace(/^origin\//, "");
  return ["main", "master", head].filter(Boolean);
}

const TRUNK_HELP =
  "Work on a feature branch in your own worktree, commit there, push that branch and open a PR or MR. If you cannot get onto a branch, stop and tell the user. Do not retry here, rename around it, or look for a bypass.";

function checkTrunk(
  segment: string,
  commandWords: string[],
  at: number,
  verb: string,
  cwd: string,
) {
  const trunk = trunks(cwd);
  const here = gitOut(cwd, "rev-parse", "--abbrev-ref", "HEAD");
  if (verb === "commit") {
    if (trunk.includes(here)) {
      block(
        `\`${segment}\` commits to ${here}, the default branch. ${TRUNK_HELP}`,
      );
    }
    return;
  }
  const args = commandWords.slice(at + 1);
  const refs = args.filter((arg) => !arg.startsWith("-")).slice(1);
  const dest = refs.map((ref) =>
    (ref.includes(":") ? (ref.split(":").pop() ?? "") : ref).replace(
      /^\+|^refs\/heads\//g,
      "",
    ),
  );
  const toTrunk =
    dest.some(
      (name) =>
        trunk.includes(name) || (name === "HEAD" && trunk.includes(here)),
    ) ||
    (!refs.length && trunk.includes(here)) ||
    args.includes("--all");
  if (toTrunk) {
    block(`\`${segment}\` pushes to the default branch. ${TRUNK_HELP}`);
  }
}

/** Read `git push` as git does: `-uf` and `+ref` force, `:ref` and `--prune` delete. A glob cannot see `-uf`. */
export function checkPush(segment: string, cwd: string) {
  const commandWords = words(segment);
  const at = commandWords.findIndex(
    (word) => word === "push" || word === "commit",
  );
  if (at < 0 || !commandWords.slice(0, at).includes("git")) {
    return;
  }
  const verb = commandWords[at] ?? "";
  checkTrunk(segment, commandWords, at, verb, cwd);
  if (verb === "commit") {
    return;
  }
  for (const arg of commandWords.slice(at + 1)) {
    const shortForce =
      arg.startsWith("-") && !arg.startsWith("--") && arg.includes("f");
    if (
      shortForce ||
      ["+", ":", "--force", "--delete", "--mirror", "--prune"].some((prefix) =>
        arg.startsWith(prefix),
      )
    ) {
      block(`\`${segment}\` force-pushes or deletes a remote ref`);
    }
  }
}
