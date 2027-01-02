import { existsSync, mkdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { EXIT } from "../../lib/errors.ts";
import { JSON_INDENT, formatJson, readJson, writePrivate } from "../../lib/json.ts";
import { obj, strs, uniq } from "../../lib/value.ts";
import {
  type SandboxProfile,
  type SandboxSettings,
  profileDomains,
  sandboxSettings,
  sandboxTmp,
  settingsPath,
} from "../../job/sandbox.ts";
import {
  SBX_INSTALL,
  SBX_PROGRAM,
  type SbxPlan,
  sbxClientEnv,
  sbxName,
  sbxPaths,
  sbxPlan,
  sbxRecordPath,
} from "../../job/sbx.ts";
import { SKILL_DIR, STATE, TERMINAL, allJobs, repoOf } from "../../job/state.ts";
import { CONFIG, type Harness, ROOT, die } from "../core/env.ts";
import { out } from "./fs-util.ts";

/** Runs one `sbx` command. Tests pass their own. */
export type SbxRunner = (args: string[]) => { code: number; out: string; err: string };

export const realSbx: SbxRunner = (args) => {
  const done = Bun.spawnSync([SBX_PROGRAM, ...args], {
    env: sbxClientEnv(),
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: done.exitCode ?? EXIT.fail,
    out: done.stdout.toString(),
    err: done.stderr.toString(),
  };
};

const CHECKS = "checks";
const SHELL_AGENT = "shell";
const ERROR_TAIL_CHARS = 600;
const PROBE_FILE = "alphonse-sandbox-check";
const PROBE_DONE = "checked";
const SIGN_IN: Record<Harness, string> = {
  claude: "type /login",
  opencode: "type /connect",
  kiro: "follow the sign-in it prints",
};

const UNLISTED_URL = "https://example.com";

const INSTALL_BUN = `set -e
version="$1"
[ "$(bun --version 2>/dev/null)" = "$version" ] && exit 0
case "$(uname -m)" in aarch64|arm64) arch=aarch64 ;; *) arch=x64 ;; esac
folder="$(mktemp -d)"
url="https://registry.npmjs.org/@oven/bun-linux-$arch/-/bun-linux-$arch-$version.tgz"
curl -fsSL "$url" -o "$folder/bun.tgz"
tar -xzf "$folder/bun.tgz" -C "$folder"
install -m 755 "$folder/package/bin/bun" /usr/local/bin/bun
rm -rf "$folder"
[ "$(bun --version)" = "$version" ]`;

const SET_UP_GIT = `set -e
git config --system --replace-all safe.directory '*'
[ -z "$1" ] || git config --system user.name "$1"
[ -z "$2" ] || git config --system user.email "$2"`;

const PROBE = `bun --version >/dev/null 2>&1 || echo "problem bun does not run in it"
curl -fsS -m 10 -o /dev/null ${UNLISTED_URL} 2>/dev/null && echo "problem it can reach any website; run \`sbx policy reset\`, then \`sbx policy init deny-all\`"
[ -S "\${SSH_AUTH_SOCK:-}" ] && echo "problem it can use your SSH agent; run \`sbx settings set ssh.agentForwardingEnabled false\`, then \`sbx daemon restart\`"
mode=""
for path in "$@"; do
  case "$path" in --*) mode="$path"; continue ;; esac
  case "$mode" in
    --writable) (echo x > "$path") 2>/dev/null || echo "problem it cannot write $path" ;;
    --new) (echo x > "$path") 2>/dev/null && echo "problem it can create $path" ;;
    --locked) (: >> "$path") 2>/dev/null && echo "problem it can change $path" ;;
    --hidden) [ -e "$path" ] && echo "problem it can see $path" ;;
  esac
done
echo ${PROBE_DONE}`;

const PRIVATE_IN_HOME = [
  ".ssh",
  ".aws",
  ".gnupg",
  ".zshrc",
  ".zshenv",
  ".bashrc",
  ".gitconfig",
  ".claude.json",
  "Desktop",
  "Documents",
  "Library",
];

const isUnder = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(folder + sep);

function jobRepos(): string[] {
  const live = allJobs().filter((job) => !TERMINAL.has(job.stage));
  return uniq([ROOT, ...live.map(repoOf)].map((repo) => realpathSync(repo)));
}

/**
 * What this project's sandboxes share with the computer. Makes the folders that must exist first.
 *
 * @throws {Refused} when a repository's `.git` is not a folder, or when `sandbox.deny_read` names a
 * path inside a shared folder, which a virtual machine cannot hide.
 */
export function planFor(settings: SandboxSettings): SbxPlan {
  const repos = jobRepos();
  for (const repo of repos) {
    const git = join(repo, ".git");
    if (!statSync(git, { throwIfNoEntry: false })?.isDirectory()) {
      die(`${git} is not a folder. Run Alphonse from the main checkout, not a linked worktree`);
    }
  }
  const locked = [
    CONFIG,
    join(STATE, "sandbox"),
    join(STATE, "hooks"),
    join(STATE, "audit-forward.json"),
  ];
  mkdirSync(join(STATE, "sandbox"), { recursive: true });
  mkdirSync(join(STATE, "hooks"), { recursive: true });
  const plan = sbxPlan(
    repos,
    locked.filter((path) => existsSync(path)),
    {
      read: settings.allow_read.map(settingsPath).filter((path) => existsSync(path)),
      write: settings.allow_write.map(settingsPath),
    },
  );
  for (const folder of plan.writable) {
    mkdirSync(folder, { recursive: true });
  }
  const shared = [...plan.readOnly, ...plan.writable];
  const exposed = settings.deny_read
    .map(settingsPath)
    .find((path) => existsSync(path) && shared.some((folder) => isUnder(path, folder)));
  if (exposed) {
    die(
      `sandbox.deny_read names ${exposed}, which is inside a folder the Docker sandbox shares, and sbx cannot hide it. Move it out of the project`,
    );
  }
  return plan;
}

const tail = (text: string): string => text.trim().slice(-ERROR_TAIL_CHARS);

function must(sbx: SbxRunner, what: string, args: string[]): string {
  const ran = sbx(args);
  if (ran.code !== EXIT.ok) {
    die(`${what} failed: sbx ${args[0] ?? ""} exited ${ran.code}: ${tail(ran.err || ran.out)}`);
  }
  return ran.out;
}

const execAs = (user: "root" | null, name: string, script: string, args: string[]): string[] => [
  "exec",
  "--no-progress",
  ...(user ? ["--user", user] : []),
  "--workdir",
  "/",
  name,
  "/bin/sh",
  "-c",
  script,
  "sh",
  ...args,
];

/**
 * Tries, from inside a sandbox and also as its root user, what an agent must not be able to do to
 * this computer: write the checkout, the git config and hooks or Alphonse's own files, or see the
 * home folder. Returns what it found wrong, so an empty list means the sandbox holds.
 */
export function sbxProblems(profile: SandboxProfile, plan: SbxPlan, sbx: SbxRunner): string[] {
  const gitDirs = plan.repos.map((repo) => join(repo, ".git"));
  const probeIn = (folder: string): string => join(folder, PROBE_FILE);
  const writable = [join(ROOT, ".worktrees"), STATE, ...gitDirs.map((git) => join(git, "objects"))];
  const closed = [
    ...plan.repos,
    ...gitDirs,
    ...gitDirs.map((git) => join(git, "hooks")).filter((path) => existsSync(path)),
    SKILL_DIR,
    join(STATE, "sandbox"),
    join(STATE, "hooks"),
  ];
  const locked = [...gitDirs.map((git) => join(git, "config")), CONFIG];
  const shared = [...plan.readOnly, ...plan.writable];
  const hidden = PRIVATE_IN_HOME.map((name) => join(homedir(), name)).filter(
    (path) => existsSync(path) && !shared.some((folder) => isUnder(folder, path)),
  );
  const args = [
    "--writable",
    ...writable.map(probeIn),
    "--new",
    ...closed.map(probeIn),
    "--locked",
    ...locked.filter((path) => existsSync(path)),
    "--hidden",
    ...hidden,
  ];
  const problems = ([null, "root"] as const).flatMap((user) => {
    const ran = sbx(execAs(user, sbxName(profile), PROBE, args));
    const lines = ran.out.split("\n").map((line) => line.trim());
    if (!lines.includes(PROBE_DONE)) {
      return [`the check did not run: ${tail(ran.err || ran.out) || `exit ${ran.code}`}`];
    }
    return lines
      .filter((line) => line.startsWith("problem "))
      .map((line) => line.slice("problem ".length));
  });
  const unseen = writable
    .map(probeIn)
    .filter((path) => !existsSync(path))
    .map((path) => `a file it wrote did not reach this computer: ${path}`);
  const leaked = closed
    .map(probeIn)
    .filter((path) => existsSync(path))
    .map((path) => `it wrote ${path} on this computer`);
  for (const path of [...writable, ...closed].map(probeIn)) {
    rmSync(path, { force: true });
  }
  return uniq([...problems, ...unseen, ...leaked]);
}

const agentOf = (profile: SandboxProfile): string => (profile === CHECKS ? SHELL_AGENT : profile);

function isCurrent(profile: SandboxProfile, paths: string[], names: string[]): boolean {
  const record = obj(readJson(sbxRecordPath(profile)));
  const isSame = formatJson(strs(record["paths"])) === formatJson(paths);
  return isSame && names.includes(sbxName(profile));
}

const gitSetting = (key: string): string => {
  const ran = Bun.spawnSync(["git", "config", "--get", key], { cwd: ROOT });
  return ran.exitCode === EXIT.ok ? ran.stdout.toString().trim() : "";
};

type Setup = { settings: SandboxSettings; plan: SbxPlan; names: string[]; sbx: SbxRunner };

function setUp(profile: SandboxProfile, { settings, plan, names, sbx }: Setup): "made" | "kept" {
  const name = sbxName(profile);
  const paths = sbxPaths(plan);
  const isKept = isCurrent(profile, paths, names);
  const recordedHosts = strs(obj(readJson(sbxRecordPath(profile)))["hosts"]);
  rmSync(sbxRecordPath(profile), { force: true });
  if (!isKept) {
    if (names.includes(name)) {
      must(sbx, `removing the old ${name}`, ["rm", "--force", name]);
    }
    out(`creating ${name} (the first time also downloads its image)`);
    must(sbx, `creating ${name}`, [
      "create",
      "--no-progress",
      "--no-input",
      "--name",
      name,
      "--skills",
      "off",
      agentOf(profile),
      ...paths,
    ]);
  }
  const hosts = profileDomains(profile, settings, plan.repos, "commit");
  const dropped = isKept ? recordedHosts.filter((host) => !hosts.includes(host)) : [];
  for (const host of dropped) {
    must(sbx, `closing ${host} in ${name}`, [
      "policy",
      "rm",
      "network",
      "--force",
      "--sandbox",
      name,
      "--resource",
      host,
    ]);
  }
  must(sbx, `opening the network of ${name}`, [
    "policy",
    "allow",
    "network",
    "--sandbox",
    name,
    hosts.join(","),
  ]);
  must(sbx, `installing Bun in ${name}`, execAs("root", name, INSTALL_BUN, [Bun.version]));
  const identity = [gitSetting("user.name"), gitSetting("user.email")];
  must(sbx, `setting up git in ${name}`, execAs("root", name, SET_UP_GIT, identity));
  mkdirSync(sandboxTmp(profile), { recursive: true });
  const problems = sbxProblems(profile, plan, sbx);
  if (problems.length) {
    die(`${name} does not protect this computer, so it was not turned on: ${problems.join("; ")}`);
  }
  const record = { name, repos: plan.repos, paths, hosts };
  writePrivate(sbxRecordPath(profile), `${formatJson(record, { indent: JSON_INDENT })}\n`);
  return isKept ? "kept" : "made";
}

function turnOn(): void {
  const cfg = obj(readJson(CONFIG));
  const { enabled: _off, ...rest } = obj(cfg["sandbox"]);
  const next = { ...cfg, sandbox: { ...rest, runner: SBX_PROGRAM } };
  writePrivate(CONFIG, `${formatJson(next, { indent: JSON_INDENT })}\n`);
}

/**
 * `tick sandbox`: creates the project's Docker sandboxes, one for the agent CLI and one for the
 * checks, proves that neither can touch the rest of the computer, and only then sets
 * `sandbox.runner` to `sbx`. Run it again after adding a repository or changing `sandbox`
 * settings; a sandbox whose shared folders have not changed is kept, with its sign-in.
 */
export function cmdSandbox(harness: Harness, sbx: SbxRunner = realSbx): void {
  if (!Bun.which(SBX_PROGRAM)) {
    die(
      `${SBX_PROGRAM} is not on PATH. On an Apple silicon Mac with macOS 14 or later: ${SBX_INSTALL}`,
    );
  }
  if (!existsSync(CONFIG)) {
    die(`${CONFIG} is missing. Run \`tick setup ${harness}\` first`);
  }
  const settings = sandboxSettings();
  const plan = planFor(settings);
  const listed = must(sbx, "listing sandboxes", ["ls", "--quiet"]);
  const names = listed.split("\n").map((line) => line.trim());
  const agent = setUp(harness, { settings, plan, names, sbx });
  setUp(CHECKS, { settings, plan, names, sbx });
  turnOn();
  out("ok    both sandboxes hold: they cannot write your checkout or see your home folder");
  out("ok    sandbox.runner is sbx: agents, board chat and checks now run in Docker sandboxes");
  if (agent === "made") {
    out(
      `next  sign in once: run \`sbx run --name ${sbxName(harness)}\`, ${SIGN_IN[harness]}, then quit`,
    );
  }
}
