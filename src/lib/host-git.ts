import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { EXIT, need } from "./errors.ts";
import { projectRoot } from "./root.ts";
import { sandboxTmpRoot } from "./sandbox-tmp.ts";

type Env = Readonly<Record<string, string | undefined>>;

const NO_HOOKS_FOLDER = "/dev/null";
const HOST_CONFIG = [
  ["core.hooksPath", NO_HOOKS_FOLDER],
  ["core.fsmonitor", "false"],
  ["diff.ignoreSubmodules", "dirty"],
] as const;

const GITLINK_ENTRY = /^160000 \S+ \d\t(?<path>.+)$/;
const GITDIR_LINE = /^gitdir: (?<target>.+?)\n*$/;
const INERT_CONFIG_KEY =
  /^(?:core\.(?:repositoryformatversion|filemode|bare|logallrefupdates|ignorecase|precomposeunicode|symlinks|worktree|sparsecheckout|sparsecheckoutcone)|index\.sparse|remote\..+\.(?:url|fetch)|branch\..+\.(?:remote|merge)|submodule\..+\.(?:url|active)|submodule\.active)$/;
const SUBMODULE_AWARE = new Set(["status", "diff"]);
const IGNORE_SUBMODULE_FILES = "--ignore-submodules=dirty";
const HOOKS_PATH_KEY = "core.hookspath";
const CONFIG_FLAG = "-c";
const CONFIG_FLAG_WIDTH = 2;

const isUnder = (path: string, folder: string): boolean => path.startsWith(folder + sep);
const realOf = (path: string): string => (existsSync(path) ? realpathSync(path) : resolve(path));
const readIfThere = (path: string): string | null =>
  existsSync(path) ? readFileSync(path, "utf8") : null;

function programSetting(
  configFile: string,
  isHarmless: (key: string) => boolean = () => false,
): string | null {
  if (!existsSync(configFile)) {
    return null;
  }
  const listed = Bun.spawnSync(["git", "config", "--file", configFile, "--list", "--name-only"]);
  if (listed.exitCode !== EXIT.ok) {
    return `${configFile} cannot be read`;
  }
  const risky = listed.stdout
    .toString()
    .split("\n")
    .find((key) => key && !INERT_CONFIG_KEY.test(key) && !isHarmless(key));
  return risky ? `${configFile} sets ${risky}` : null;
}

const isOverridden = (key: string): boolean => key === HOOKS_PATH_KEY;

type Zones = { worktrees: string; agentFolders: string[] };

const AGENT_HOME_FOLDERS = [".claude/projects", ".local/share/opencode", ".kiro"];

function zones(): Zones {
  const root = projectRoot();
  const worktrees = realOf(join(root, ".worktrees"));
  const state = realOf(join(root, ".planning"));
  const inHome = AGENT_HOME_FOLDERS.map((folder) => realOf(join(homedir(), folder)));
  const temp = realOf(sandboxTmpRoot(root));
  return { worktrees, agentFolders: [worktrees, state, temp, ...inHome] };
}

const isAgentWritable = (path: string, { agentFolders }: Zones): boolean =>
  agentFolders.some((folder) => path === folder || isUnder(path, folder));

function linkedGitDir(pointer: string): string | null {
  const target = GITDIR_LINE.exec(readFileSync(pointer, "utf8"))?.groups?.["target"];
  return target ? realOf(resolve(dirname(pointer), target)) : null;
}

function linkProblem(pointer: string, gitDir: string | null, known: Zones): string | null {
  const commonText = gitDir && readIfThere(join(gitDir, "commondir"));
  if (!gitDir || !commonText) {
    return `${pointer} does not point at a git worktree`;
  }
  const common = realOf(resolve(gitDir, commonText.trim()));
  const isWorktreeOfRepo = dirname(gitDir) === join(common, "worktrees");
  if (!isWorktreeOfRepo || isAgentWritable(dirname(common), known)) {
    return `${pointer} points at ${gitDir}, which is not a worktree of the project's repository`;
  }
  return programSetting(join(gitDir, "config.worktree"), isOverridden);
}

function worktreeTop(path: string, known: Zones): string | null {
  if (!isUnder(path, known.worktrees)) {
    return null;
  }
  const [name = ""] = relative(known.worktrees, path).split(sep);
  return join(known.worktrees, name);
}

type Checked = { problem: string | null; pin: Record<string, string> };

const refused = (problem: string): Checked => ({ problem, pin: {} });

function checkWorktree(top: string, known: Zones): Checked {
  const link = join(top, ".git");
  if (!lstatSync(link, { throwIfNoEntry: false })?.isFile()) {
    return refused(`${top} has lost its .git link`);
  }
  const gitDir = linkedGitDir(link);
  const problem = linkProblem(link, gitDir, known);
  return problem || !gitDir
    ? refused(problem ?? `${link} is not a git link`)
    : {
        problem: null,
        pin: { GIT_DIR: gitDir, GIT_COMMON_DIR: dirname(dirname(gitDir)), GIT_WORK_TREE: top },
      };
}

function checkRepository(path: string): string | null {
  const link = join(path, ".git");
  if (!lstatSync(link, { throwIfNoEntry: false })?.isDirectory()) {
    return null;
  }
  return existsSync(join(link, "commondir"))
    ? `${join(link, "commondir")} makes git read another repository`
    : programSetting(join(link, "config.worktree"), isOverridden);
}

function checkFolder(folder: string): Checked {
  if (!existsSync(folder)) {
    return { problem: null, pin: {} };
  }
  const known = zones();
  const path = realpathSync(folder);
  const top = worktreeTop(path, known);
  if (top) {
    return checkWorktree(top, known);
  }
  return isAgentWritable(path, known)
    ? refused(`${path} is a folder agents write, so it cannot be used as a repository`)
    : { problem: checkRepository(path), pin: {} };
}

/**
 * Why git must not run in this folder outside the sandbox, or null when it may.
 *
 * An agent can write its worktree and most of `.git`. By swapping the worktree's `.git` link, or
 * adding a `commondir`, it could make git read a config that starts a program on the host. A job
 * worktree must therefore be linked to a repository the agent did not make, and the config it can
 * reach must hold only settings that start nothing.
 */
export const gitLinkProblem = (folder: string): string | null => checkFolder(folder).problem;

/**
 * The environment for a git, `gh` or `glab` command Alphonse runs outside the sandbox. Git runs no
 * hook and no file monitor with it, whatever the repository's config says, and the human key is
 * left out. In a job worktree git is also told which repository to use, so it never reads the
 * worktree's own `.git` link, which a running agent could swap at any moment.
 *
 * @throws {Refused} for the reason {@link gitLinkProblem} gives.
 */
export function hostGitEnv(
  folder: string,
  env: Env = process.env,
): Record<string, string | undefined> {
  const { problem, pin } = checkFolder(folder);
  need(!problem, `git was not run: ${problem}`);
  const { ALPHONSE_HUMAN_KEY: _key, ...rest } = env;
  const inherited = Number(rest["GIT_CONFIG_COUNT"] ?? 0) || 0;
  const settings = HOST_CONFIG.flatMap(([key, value], index) => [
    [`GIT_CONFIG_KEY_${inherited + index}`, key],
    [`GIT_CONFIG_VALUE_${inherited + index}`, value],
  ]);
  return {
    ...rest,
    ...pin,
    ...Object.fromEntries(settings),
    GIT_CONFIG_COUNT: String(inherited + HOST_CONFIG.length),
  };
}

function nestedGitDirProblem(gitDir: string): string | null {
  if (existsSync(join(gitDir, "commondir"))) {
    return `${gitDir} points at another repository`;
  }
  const hooks = join(gitDir, "hooks");
  const hook = existsSync(hooks)
    ? readdirSync(hooks).find((name) => !name.endsWith(".sample"))
    : undefined;
  if (hook) {
    return `${join(hooks, hook)} is a hook`;
  }
  return programSetting(join(gitDir, "config")) ?? programSetting(join(gitDir, "config.worktree"));
}

function nestedRepoProblem(folder: string, env: Env): string | null {
  const listed = Bun.spawnSync(["git", "ls-files", "--stage", "-z"], {
    cwd: folder,
    env,
  });
  for (const entry of listed.stdout.toString().split("\0")) {
    const path = GITLINK_ENTRY.exec(entry)?.groups?.["path"];
    const link = path ? join(folder, path, ".git") : "";
    if (!link || !existsSync(link)) {
      continue;
    }
    const gitDir = lstatSync(link).isDirectory() ? link : linkedGitDir(link);
    const problem = gitDir ? nestedGitDirProblem(gitDir) : `${link} is not a git link`;
    if (problem) {
      return `the nested repository ${path} could run a program: ${problem}`;
    }
  }
  return null;
}

function subcommandIndex(args: readonly string[]): number {
  let at = 0;
  while (args[at] === CONFIG_FLAG) {
    at += CONFIG_FLAG_WIDTH;
  }
  return at;
}

/**
 * The arguments to run one git command with outside the sandbox, given the environment
 * {@link hostGitEnv} made. `status` and `diff` gain a flag that keeps git from starting a second
 * git inside a nested repository; `add` has no such flag, so the nested repositories' configs are
 * checked instead.
 *
 * @throws {Refused} when a nested repository could start a program.
 */
export function hostGitArgs(args: readonly string[], folder: string, env: Env): string[] {
  const at = subcommandIndex(args);
  const subcommand = args[at] ?? "";
  if (subcommand === "add") {
    const nested = nestedRepoProblem(folder, env);
    need(!nested, `git was not run: ${nested}`);
  }
  return SUBMODULE_AWARE.has(subcommand)
    ? [...args.slice(0, at + 1), IGNORE_SUBMODULE_FILES, ...args.slice(at + 1)]
    : [...args];
}
