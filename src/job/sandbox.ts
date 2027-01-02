import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { replaceFile } from "../lib/plain-file.ts";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { hostArgv, promptRefusal } from "../lib/compat.ts";
import { git } from "../lib/git.ts";
import { EXIT, die, need } from "../lib/errors.ts";
import { JSON_INDENT, formatJson } from "../lib/json.ts";
import { makeSandboxTmp, sandboxTmpRoot } from "../lib/sandbox-tmp.ts";
import { uniq } from "../lib/value.ts";
import type { Harness } from "../tick/core/env.ts";
import {
  GIT_CEILING_VARIABLE,
  IN_SBX_VARIABLE,
  SBX_PROGRAM,
  sbxClientEnv,
  sbxCommand,
  sbxName,
} from "./sbx.ts";
import { ROOT, SKILL_DIR, STATE, config, loadJob, repoOf } from "./state.ts";

/** The sandbox runner every agent CLI is wrapped in: `@anthropic-ai/sandbox-runtime`. */
export const SANDBOX_PROGRAM = "srt";

/** The command that installs {@link SANDBOX_PROGRAM}, quoted in every refusal. */
export const SANDBOX_INSTALL = "bun add -g @anthropic-ai/sandbox-runtime";

type HarnessSandbox = {
  domains: string[];
  writes: string[];
  readonlyHome: string[];
  reviewReads: string[] | null;
  argv: (argv: string[]) => string[];
};

const OPENCODE_STANDALONE = "--standalone";

function withOpencodeStandalone(argv: string[]): string[] {
  const [program = "", subcommand = "", ...rest] = argv;
  const isRun = subcommand === "run";
  const hasFlag = rest.includes(OPENCODE_STANDALONE);
  return isRun && !hasFlag ? [program, subcommand, OPENCODE_STANDALONE, ...rest] : argv;
}

/**
 * What each agent CLI needs inside the sandbox: the hosts of its own service, the folders in the
 * home directory it writes, the folders under those that must stay read-only because the CLI runs
 * what they hold, the home paths it still reads while a review hides the rest (null leaves the
 * home folder readable), and the change its argv needs. Sources are listed in docs/sandbox.md.
 */
export const HARNESS_SANDBOX: Record<Harness, HarnessSandbox> = {
  claude: {
    domains: ["api.anthropic.com"],
    writes: ["~/.claude/projects"],
    readonlyHome: [],
    reviewReads: ["~/.claude", "~/.claude.json", "~/.local/share/claude", "~/Library/Keychains"],
    argv: (argv) => argv,
  },
  opencode: {
    domains: ["opencode.ai", "*.opencode.ai", "models.dev"],
    writes: ["~/.local/share/opencode"],
    readonlyHome: [],
    reviewReads: [
      "~/.config/opencode",
      "~/.local/share/opencode",
      "~/.local/state/opencode",
      "~/.cache/opencode",
      "~/.opencode",
    ],
    argv: withOpencodeStandalone,
  },
  kiro: {
    domains: [
      "app.kiro.dev",
      "eu-central-1.app.kiro.dev",
      "assets.app.kiro.dev",
      "cli.kiro.dev",
      "prod.us-east-1.auth.desktop.kiro.dev",
      "prod.us-east-1.telemetry.desktop.kiro.dev",
      "prod.download.desktop.kiro.dev",
      "prod.download.cli.kiro.dev",
      "desktop-release.q.us-east-1.amazonaws.com",
      "q.us-east-1.amazonaws.com",
      "q.eu-central-1.amazonaws.com",
      "runtime.us-east-1.kiro.dev",
      "runtime.eu-central-1.kiro.dev",
      "management.us-east-1.kiro.dev",
      "management.eu-central-1.kiro.dev",
      "telemetry.us-east-1.kiro.dev",
      "telemetry.eu-central-1.kiro.dev",
    ],
    writes: ["~/.kiro"],
    readonlyHome: [
      "~/.kiro/agents",
      "~/.kiro/hooks",
      "~/.kiro/settings",
      "~/.kiro/skills",
      "~/.kiro/steering",
      "~/.kiro/workflows",
      "~/.kiro/powers",
    ],
    reviewReads: null,
    argv: (argv) => argv,
  },
};

/** Hosts every pass may reach whatever its CLI: the npm registry, for `bun install`. */
export const COMMON_DOMAINS = ["registry.npmjs.org"];

/** Credential stores no agent may read unless `sandbox.allow_read` names them. */
export const SECRET_PATHS = [
  "~/.ssh",
  "~/.aws",
  "~/.gnupg",
  "~/.azure",
  "~/.kube",
  "~/.docker",
  "~/.config/gcloud",
  "~/.netrc",
  "~/.git-credentials",
];

const GIT_USER_CONFIGS = ["~/.gitconfig", "~/.config/git/config"];
const GIT_INCLUDE_KEYS = String.raw`^include(if\..*)?\.path$`;

const REVIEW_TOOL_READS = [
  ...GIT_USER_CONFIGS,
  "~/.config/git/ignore",
  "~/.local/bin",
  "~/.bun",
  "~/.nvm",
  "~/.volta",
  "~/.deno",
  "~/.asdf",
  "~/.local/share/mise",
  "~/.pyenv",
  "~/.cargo/bin",
  "~/.rustup",
];

const PROJECT_POLICY_PATHS = [
  ".claude",
  ".opencode",
  "opencode.json",
  "opencode.jsonc",
  ".kiro",
  ".planning/alphonse/config.json",
  ".planning/alphonse/sandbox",
  ".planning/alphonse/hooks",
  ".planning/alphonse/audit-forward.json",
];

const GITHUB_API = "api.github.com";
const GITHUB = "github.com";
const REMOTE_HOST = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?(?<host>[^:/]+)/i;

const RUNNERS = [SANDBOX_PROGRAM, SBX_PROGRAM] as const;

/** `srt` limits a process on this computer; `sbx` runs it in a Docker sandbox, a virtual machine. */
export type SandboxRunner = (typeof RUNNERS)[number];

/** The `sandbox` block of `.planning/alphonse/config.json`, with defaults applied. */
export type SandboxSettings = {
  enabled: boolean;
  runner: SandboxRunner;
  allowed_domains: string[];
  allow_write: string[];
  allow_read: string[];
  deny_read: string[];
  allow_local_binding: boolean;
  confine_reviews: boolean;
};

const SANDBOX_DEFAULTS: SandboxSettings = {
  enabled: true,
  runner: SANDBOX_PROGRAM,
  allowed_domains: [],
  allow_write: [],
  allow_read: [],
  deny_read: [],
  allow_local_binding: false,
  confine_reviews: true,
};

const LIST_KEYS = ["allowed_domains", "allow_write", "allow_read", "deny_read"] as const;
const FLAG_KEYS = ["enabled", "allow_local_binding", "confine_reviews"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Reads and checks the `sandbox` block of the project config.
 *
 * @throws {Refused} when the block or one of its keys has the wrong type.
 */
export function sandboxSettings(raw: unknown = config()["sandbox"]): SandboxSettings {
  if (raw === undefined) {
    return SANDBOX_DEFAULTS;
  }
  need(isRecord(raw), "sandbox must be an object");
  const known = new Set<string>(["runner", ...LIST_KEYS, ...FLAG_KEYS]);
  const unknown = Object.keys(raw).filter((key) => !known.has(key));
  need(!unknown.length, `sandbox has unknown keys: ${unknown.join(", ")}`);
  const list = (key: (typeof LIST_KEYS)[number]): string[] => {
    const value = raw[key] ?? SANDBOX_DEFAULTS[key];
    const isList =
      Array.isArray(value) && value.every((item) => typeof item === "string" && item !== "");
    need(isList, `sandbox.${key} must be a list of strings`);
    return value;
  };
  const flag = (key: (typeof FLAG_KEYS)[number]): boolean => {
    const value = raw[key] ?? SANDBOX_DEFAULTS[key];
    need(typeof value === "boolean", `sandbox.${key} must be true or false`);
    return value;
  };
  const runner = RUNNERS.find((option) => option === (raw["runner"] ?? SANDBOX_DEFAULTS.runner));
  need(runner, `sandbox.runner must be one of: ${RUNNERS.join(", ")}`);
  return {
    enabled: flag("enabled"),
    runner,
    allowed_domains: list("allowed_domains"),
    allow_write: list("allow_write"),
    allow_read: list("allow_read"),
    deny_read: list("deny_read"),
    allow_local_binding: flag("allow_local_binding"),
    confine_reviews: flag("confine_reviews"),
  };
}

const expandHome = (path: string): string =>
  path === "~" || path.startsWith("~/") ? `${homedir()}${path.slice("~".length)}` : path;

/** A path from the `sandbox` settings as an absolute one: `~` is the home folder. */
export const settingsPath = (path: string): string => resolve(ROOT, expandHome(path));
const absolute = settingsPath;

/**
 * The hosts of the project's `origin` remote that git and the forge CLI use to push and open PRs.
 *
 * @example
 * forgeDomains("git@github.com:acme/app.git"); // ["github.com", "api.github.com"]
 */
export function forgeDomains(remoteUrl: string): string[] {
  const host = REMOTE_HOST.exec(remoteUrl.trim())?.groups?.["host"]?.toLowerCase();
  if (!host) {
    return [];
  }
  return host === GITHUB ? [GITHUB, GITHUB_API] : [host];
}

function originUrl(repo: string): string {
  const result = git(["remote", "get-url", "origin"], repo);
  return result.code === EXIT.ok ? result.stdout : "";
}

const isFile = (path: string): boolean =>
  statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

function includesOf(configFile: string): string[] {
  const listed = git(
    ["config", "--file", configFile, "-z", "--get-regexp", GIT_INCLUDE_KEYS],
    ROOT,
  );
  return listed.stdout
    .split("\0")
    .filter(Boolean)
    .map((entry) => entry.slice(entry.indexOf("\n") + 1))
    .map((path) => resolve(dirname(configFile), expandHome(path)));
}

/**
 * The files the user's git config includes, and the files those include. Git stops with an error
 * when it cannot read one, even one whose `includeIf` condition does not match, so a review that
 * hides the home folder must still show them.
 */
export function gitConfigIncludes(configs: string[] = GIT_USER_CONFIGS.map(absolute)): string[] {
  const seen = new Set(configs);
  for (const configFile of seen) {
    const included = isFile(configFile) ? includesOf(configFile) : [];
    for (const path of included.filter(isFile)) {
      seen.add(path);
    }
  }
  return [...seen].filter((path) => !configs.includes(path));
}

type JobScope = { repo: string | null; worktree: string | null; isReview: boolean };

const NO_JOB: JobScope = { repo: null, worktree: null, isReview: false };

function jobScope(jid: string | undefined): JobScope {
  if (!jid) {
    return NO_JOB;
  }
  try {
    const job = loadJob(jid);
    return { repo: repoOf(job), worktree: job.worktree, isReview: Boolean(job.review) };
  } catch {
    return NO_JOB;
  }
}

/** A path `srt` reads as itself, never as a pattern, so it holds even before the path exists. */
export type LiteralPath = { path: string; literal: true };

const literal = (path: string): LiteralPath => ({ path, literal: true });

/** The `srt` settings for one agent pass, as the JSON object written to its settings file. */
export type SrtSettings = {
  network: {
    allowedDomains: string[];
    deniedDomains: string[];
    allowLocalBinding: boolean;
  };
  filesystem: {
    denyRead: LiteralPath[];
    allowRead: string[];
    allowWrite: string[];
    denyWrite: LiteralPath[];
  };
};

function gitControlFiles(gitDir: string): string[] {
  const worktrees = join(gitDir, "worktrees");
  const perWorktree = existsSync(worktrees)
    ? readdirSync(worktrees).map((name) => join(worktrees, name, "config.worktree"))
    : [];
  return [join(gitDir, "config"), join(gitDir, "hooks"), ...perWorktree];
}

const CHECKED_OUT_REF = /^ref: (?<ref>refs\/heads\/.+)$/m;
const INTEGRATION_REFS = ["refs/heads/main", "refs/heads/master"];

/*
 * What git writes to commit, switch or move a branch in the checkout itself. A job's worktree keeps
 * its own copies under .git/worktrees, so it can still commit. On Linux srt puts an empty file where
 * a refused path is missing, which git would read as a broken branch, so only files that exist count.
 */
function checkoutFiles(gitDir: string): string[] {
  const head = join(gitDir, "HEAD");
  if (!existsSync(head)) {
    return [];
  }
  const ref = CHECKED_OUT_REF.exec(readFileSync(head, "utf8"))?.groups?.["ref"];
  const names = ["HEAD", "index", "logs/HEAD", ...(ref ? [ref] : []), ...INTEGRATION_REFS];
  return uniq(names)
    .map((name) => join(gitDir, name))
    .filter((path) => process.platform !== "linux" || existsSync(path));
}

const isAtOrUnder = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(folder + sep);

/**
 * The paths that make `path` readable without naming a parent of a writable folder. On Linux
 * `srt` mounts a readable path read-only over the writable folders inside it, so a folder that
 * holds one is replaced by its other entries.
 */
export function readableAround(path: string, writable: string[]): string[] {
  if (writable.some((folder) => isAtOrUnder(path, folder))) {
    return [];
  }
  const holdsWritable = writable.some((folder) => isAtOrUnder(folder, path));
  if (!holdsWritable || !existsSync(path)) {
    return [path];
  }
  return readdirSync(path).flatMap((name) => readableAround(join(path, name), writable));
}

// macOS checks a rule by path, so a readable folder leaves the writable ones inside it alone, and
// a folder split into its entries cannot be listed or used as a working directory.
const reopen = (path: string, writable: string[]): string[] =>
  process.platform === "linux" ? readableAround(path, writable) : [path];

const CHECKS_SANDBOX: HarnessSandbox = {
  domains: [],
  writes: [],
  readonlyHome: [],
  reviewReads: [],
  argv: (argv) => argv,
};

/** Whether git may commit, switch or move a branch in the user's own checkout. */
export type CheckoutAccess = "locked" | "writable";

/** Which sandbox a command gets: one of the three CLIs, or the gate's `checks`. */
export type SandboxProfile = Harness | "checks";

const profileOf = (name: SandboxProfile): HarnessSandbox =>
  name === "checks" ? CHECKS_SANDBOX : HARNESS_SANDBOX[name];

/** Every host one sandbox may reach: its CLI's own service, the npm registry, the forge and `sandbox.allowed_domains`. */
export function profileDomains(
  name: SandboxProfile,
  settings: SandboxSettings,
  repos: string[],
): string[] {
  const forge = repos.flatMap((repo) => forgeDomains(originUrl(repo)));
  return uniq([
    ...profileOf(name).domains,
    ...COMMON_DOMAINS,
    ...forge,
    ...settings.allowed_domains,
  ]);
}

/**
 * Builds the sandbox for one agent pass or one run of the checks. Writes are limited to the job
 * worktrees, the job state folder and the repository's git folder; the project's Alphonse policy
 * files, config and git hooks stay read-only; credential stores cannot be read; the network
 * reaches only the CLI's own service, the forge and the npm registry, plus
 * `sandbox.allowed_domains`. With `home` set to `"hidden"`, for a review, the rest of the home
 * folder cannot be read either, except by a CLI whose `reviewReads` is null. With `checkout` set to
 * `"locked"`, git cannot commit, switch or move a branch in the checkout; only board chat, which the
 * user may ask to commit there, gets `"writable"`.
 */
export function srtSettings(
  name: SandboxProfile,
  settings: SandboxSettings,
  repos: string[] = [ROOT],
  home: "readable" | "hidden" = "readable",
  checkout: CheckoutAccess = "locked",
): SrtSettings {
  const cli = profileOf(name);
  const reviewReads = home === "hidden" ? cli.reviewReads : null;
  const hiddenHome = reviewReads ? [homedir()] : [];

  const gitDirs = repos.map((repo) => join(repo, ".git"));
  const allowWrite = uniq([
    join(ROOT, ".worktrees"),
    STATE,
    sandboxTmp(name),
    ...gitDirs,
    ...cli.writes.map(absolute),
    ...settings.allow_write.map(absolute),
  ]);
  const reopened = reviewReads
    ? [
        ROOT,
        ...repos,
        SKILL_DIR,
        sandboxTmp(name),
        ...[...reviewReads, ...REVIEW_TOOL_READS].map(absolute),
        ...gitConfigIncludes(),
      ]
    : [];
  const secrets = [...SECRET_PATHS, ...settings.deny_read].map(absolute);
  const denyRead = [...hiddenHome, ...secrets];
  const isSecret = (path: string) => secrets.some((secret) => isAtOrUnder(path, secret));
  const denyWrite = [
    ...PROJECT_POLICY_PATHS.map((path) => join(ROOT, path)),
    ...gitDirs.flatMap(gitControlFiles),
    ...(checkout === "locked" ? gitDirs.flatMap(checkoutFiles) : []),
    ...cli.readonlyHome.map(absolute),
  ];
  return {
    network: {
      allowedDomains: profileDomains(name, settings, repos),
      deniedDomains: [],
      allowLocalBinding: settings.allow_local_binding,
    },
    filesystem: {
      denyRead: uniq(denyRead).map(literal),
      allowRead: uniq([
        ...reopened.flatMap((path) => reopen(path, allowWrite)).filter((path) => !isSecret(path)),
        ...settings.allow_read.map(absolute),
      ]),
      allowWrite,
      denyWrite: uniq(denyWrite).map(literal),
    },
  };
}

const isSandboxHarness = (name: string): name is Harness => Object.hasOwn(HARNESS_SANDBOX, name);

/**
 * Where the settings file of one sandbox is written, read-only to what runs inside it. A review
 * and board chat have their own files, so a pass that waits for the agent slot cannot replace
 * their rules, nor they its.
 */
export function sandboxSettingsPath(
  name: SandboxProfile,
  home: "readable" | "hidden" = "readable",
  checkout: CheckoutAccess = "locked",
): string {
  const chat = checkout === "writable" ? "-chat" : "";
  const review = home === "hidden" ? "-review" : "";
  return join(STATE, "sandbox", `${name}${chat}${review}.json`);
}

// A Docker sandbox sees only the folders it was created with, and no srt rule breaks git init there.
const isInsideProject = (): boolean => sandboxSettings().runner === SBX_PROGRAM;

/**
 * The temp folder a sandboxed command gets in place of the shared one. Under `srt` it is outside
 * the project, see {@link sandboxTmpRoot}; in a Docker sandbox it is inside the job state.
 */
export const sandboxTmp = (name: SandboxProfile): string =>
  isInsideProject() ? join(STATE, "tmp", name) : join(sandboxTmpRoot(ROOT), name);

/** Makes {@link sandboxTmp} and returns it. */
export function ensureSandboxTmp(name: SandboxProfile): string {
  if (!isInsideProject()) {
    return makeSandboxTmp(ROOT, name);
  }
  const path = sandboxTmp(name);
  mkdirSync(path, { recursive: true });
  return path;
}

type Env = Record<string, string | undefined>;

// Claude Code ignores TMPDIR on macOS and uses /tmp, which the sandbox refuses, so its Bash tool fails.
const TMP_VARIABLES = ["TMPDIR", "TMP", "TEMP", "CLAUDE_CODE_TMPDIR"];
const INSIDE_SANDBOX_VARIABLES = ["SANDBOX_RUNTIME", IN_SBX_VARIABLE];

/**
 * A command line and environment, ready to spawn. `stop` is set when the command runs in a virtual
 * machine: killing `argv` ends only the client here, so pass the command to {@link stopSandbox}.
 */
export type AgentCommand = { argv: string[]; env: Env; stop?: string[] };

/** Stops the virtual machine a command ran in, and with it everything the command left running. */
export function stopSandbox({ stop }: AgentCommand): void {
  if (stop) {
    Bun.spawnSync(stop, { env: sbxClientEnv(), stdin: "ignore" });
  }
}

/**
 * Wraps a command in the named sandbox, an `srt` one or, with `sandbox.runner` set to `sbx`, a
 * Docker one ({@link sbxCommand}), or returns it unchanged when `sandbox.enabled` is false
 * or the caller already runs inside a sandbox (`SANDBOX_RUNTIME` or `ALPHONSE_IN_SBX`), whose rules then
 * hold for the command as well. Writes the `srt` settings file and points the command's temp
 * folder at {@link sandboxTmp}, through `env` inside the sandbox: `srt` keeps the system temp
 * folder for its own sockets, whose paths must stay short.
 *
 * @throws {Refused} when the sandbox is on and `srt` is not on PATH, naming the install command.
 * @example
 * sandboxCommand("opencode", ["opencode", "run", "hi"], process.env, "j-12").argv;
 * // ["srt", "--settings", ".../sandbox/opencode.json", "--", "env", "TMPDIR=...", "TMP=...",
 * //  "TEMP=...", "CLAUDE_CODE_TMPDIR=...", "GIT_CEILING_DIRECTORIES=...", "opencode", "run",
 * //  "--standalone", "hi"]
 */
export function sandboxCommand(
  name: SandboxProfile,
  argv: string[],
  env: Env,
  jid?: string,
  checkout: CheckoutAccess = "locked",
): AgentCommand {
  const settings = sandboxSettings();
  const isInsideSandbox = INSIDE_SANDBOX_VARIABLES.some((variable) => process.env[variable]);
  if (!settings.enabled || isInsideSandbox) {
    return { argv: hostArgv(argv), env };
  }
  const { repo, worktree, isReview } = jobScope(jid);
  if (settings.runner === SBX_PROGRAM) {
    const workdir = (name === "checks" && (worktree ?? repo)) || ROOT;
    const inner = profileOf(name).argv(argv);
    const run = { profile: name, argv: inner, env, tmp: sandboxTmp(name), repo: repo ?? ROOT };
    return { ...sbxCommand(run, workdir), stop: [SBX_PROGRAM, "stop", sbxName(name)] };
  }
  const srtRefusal = promptRefusal(SANDBOX_PROGRAM);
  if (srtRefusal) {
    die(
      `the agent sandbox is on and ${srtRefusal}. Install it: ${SANDBOX_INSTALL} (Linux also needs bubblewrap, socat and ripgrep; Windows also needs \`bunx @anthropic-ai/sandbox-runtime windows-install\` once). To run agents without it, set "sandbox": {"enabled": false} in .planning/alphonse/config.json`,
      EXIT.blocked,
    );
  }
  const home = isReview && settings.confine_reviews ? "hidden" : "readable";
  const repos = repo && repo !== ROOT ? [ROOT, repo] : [ROOT];
  const path = sandboxSettingsPath(name, home, checkout);
  mkdirSync(join(STATE, "sandbox"), { recursive: true });
  replaceFile(
    path,
    `${formatJson(srtSettings(name, settings, repos, home, checkout), { indent: JSON_INDENT })}\n`,
  );
  const tmp = ensureSandboxTmp(name);
  const tmpEnv = [...TMP_VARIABLES, GIT_CEILING_VARIABLE].map((variable) => `${variable}=${tmp}`);
  return {
    argv: [
      SANDBOX_PROGRAM,
      "--settings",
      path,
      "--",
      "env",
      ...tmpEnv,
      ...hostArgv(profileOf(name).argv(argv)),
    ],
    env,
  };
}

/**
 * {@link sandboxCommand} for the board's engines, which hold the CLI's name as a plain string. The
 * checkout stays writable to git, because the user may ask board chat to commit there.
 *
 * @throws {Refused} for a name that is not one of the three CLIs, so no agent runs unsandboxed.
 */
export function sandboxEngineCommand(
  engine: string,
  argv: string[],
  env: Env,
  jid?: string,
): AgentCommand {
  if (!isSandboxHarness(engine)) {
    return die(`no sandbox is defined for ${engine}`, EXIT.blocked);
  }
  return sandboxCommand(engine, argv, env, jid, "writable");
}
