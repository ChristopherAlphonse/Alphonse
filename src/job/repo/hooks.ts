import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { EXIT, need } from "../../lib/errors.ts";
import { git } from "../../lib/git.ts";
import { type AgentCommand, sandboxCommand, sandboxTmp } from "../sandbox.ts";

const COMMIT_HOOKS = ["pre-commit", "prepare-commit-msg", "commit-msg"] as const;
const PUSH_HOOKS = ["pre-push"] as const;
const NOT_PUSHED_YET = "0000000000000000000000000000000000000000";

const COMMIT_SCRIPT = [
  "git hook run --ignore-missing pre-commit",
  'git hook run --ignore-missing prepare-commit-msg -- "$1" message',
  'git hook run --ignore-missing commit-msg -- "$1"',
].join(" && ");

/** The environment for a command that runs project code: everything but the human key, and no editor. */
export function withoutHumanKey(): Record<string, string | undefined> {
  const { ALPHONSE_HUMAN_KEY: _key, ...env } = process.env;
  return { ...env, GIT_EDITOR: ":" };
}

function hookFolder(worktree: string): string {
  const configured = Bun.spawnSync(["git", "config", "--type=path", "--get", "core.hooksPath"], {
    cwd: worktree,
  });
  const path = configured.exitCode === EXIT.ok ? configured.stdout.toString().trim() : "";
  const common = git(["rev-parse", "--git-common-dir"], worktree).stdout.trim();
  return resolve(worktree, path || join(common, "hooks"));
}

function hasHook(worktree: string, names: readonly string[]): boolean {
  const folder = hookFolder(worktree);
  return names.some((name) => {
    try {
      accessSync(join(folder, name), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });
}

function hookInput(name: string, text: string): string {
  const folder = sandboxTmp("checks");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, name);
  rmSync(path, { force: true });
  writeFileSync(path, text, { flag: "wx" });
  return path;
}

/** The project's commit hooks as one sandboxed command, and the message file they may edit. */
export type CommitHooks = { command: AgentCommand; messageFile: string };

/**
 * The project's own commit hooks, to run before Alphonse commits a job, or null when it has none.
 * They run in the `checks` sandbox because a hook in the worktree, or a script it calls, is a file
 * the agent can write. The commit itself then runs outside the sandbox with no hooks, so commit
 * signing keeps working.
 */
export function commitHooks(worktree: string, jid: string, title: string): CommitHooks | null {
  if (!hasHook(worktree, COMMIT_HOOKS)) {
    return null;
  }
  const messageFile = hookInput(`${jid}-commit-message`, `${title}\n`);
  const argv = ["/bin/sh", "-c", COMMIT_SCRIPT, "sh", messageFile];
  return { command: sandboxCommand("checks", argv, withoutHumanKey(), jid), messageFile };
}

/**
 * The commit message once the hooks have run, since a hook may rewrite it.
 *
 * @throws {Refused} when a hook replaced the file with a link, which could point at any file here.
 */
export function messageAfter(hooks: CommitHooks): string {
  const isPlainFile = lstatSync(hooks.messageFile, { throwIfNoEntry: false })?.isFile();
  need(isPlainFile, `a commit hook replaced ${hooks.messageFile}`);
  return readFileSync(hooks.messageFile, "utf8").trim();
}

/** The project's `pre-push` hook as a sandboxed command, or null when it has none. */
export function pushHook(
  worktree: string,
  jid: string,
  branch: string,
  remoteUrl: string,
): AgentCommand | null {
  if (!hasHook(worktree, PUSH_HOOKS)) {
    return null;
  }
  const ref = `refs/heads/${branch}`;
  const local = git(["rev-parse", ref], worktree).stdout.trim();
  const remote = git(
    ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}`],
    worktree,
  );
  const remoteTip = remote.code === EXIT.ok ? remote.stdout.trim() : NOT_PUSHED_YET;
  const refs = hookInput(`${jid}-push-refs`, `${ref} ${local} ${ref} ${remoteTip}\n`);
  const argv = ["git", "hook", "run", `--to-stdin=${refs}`, "pre-push", "--", "origin", remoteUrl];
  return sandboxCommand("checks", argv, withoutHumanKey(), jid);
}

/** Installs a worktree's packages, for a commit hook that needs them, as a sandboxed command. */
export function hookDepsCommand(jid: string): AgentCommand {
  const argv = ["bun", "install", "--frozen-lockfile", "--ignore-scripts"];
  const env = { ...withoutHumanKey(), BUN_INSTALL_CACHE_DIR: join(sandboxTmp("checks"), "bun") };
  return sandboxCommand("checks", argv, env, jid);
}
