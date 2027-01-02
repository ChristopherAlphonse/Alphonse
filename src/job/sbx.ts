import { existsSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { basename, isAbsolute, join, sep } from "node:path";
import { EXIT, die, need } from "../lib/errors.ts";
import { readJson } from "../lib/json.ts";
import { obj, strs, uniq } from "../lib/value.ts";
import { ROOT, SKILL_DIR, STATE } from "./state.ts";

/** The Docker Sandboxes CLI. Each sandbox it makes is a small virtual machine. */
export const SBX_PROGRAM = "sbx";

/** The command that installs {@link SBX_PROGRAM} on macOS, quoted in every refusal. */
export const SBX_INSTALL = "brew trust docker/tap && brew install docker/tap/sbx && sbx login";

/** The command that creates, checks and turns on the project's sandboxes. */
const SBX_SETUP = "bin/tick sandbox";

/** Set for every command inside a Docker sandbox, so Alphonse's own commands know they are in one. */
export const IN_SBX_VARIABLE = "ALPHONSE_IN_SBX";

/** Set to the temp folder, so git never walks up out of it into a repository above. */
export const GIT_CEILING_VARIABLE = "GIT_CEILING_DIRECTORIES";

const NAME_HASH_CHARS = 8;
const NAME_PROJECT_CHARS = 24;
const GIT_WRITABLE = ["objects", "refs", "logs", "worktrees"];
const READ_ONLY = ":ro";

type Env = Record<string, string | undefined>;

/** One sandbox per project and per profile: an agent CLI, or `checks`. */
export function sbxName(profile: string, root = ROOT): string {
  const project =
    basename(root)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, NAME_PROJECT_CHARS)
      .replace(/-$/, "") || "project";
  const hash = createHash("sha256").update(root).digest("hex").slice(0, NAME_HASH_CHARS);
  return `alphonse-${project}-${hash}-${profile}`;
}

/** What a project's sandboxes may reach on this computer, as `sbx create` path arguments. */
export type SbxPlan = { repos: string[]; readOnly: string[]; writable: string[] };

const isUnder = (path: string, folder: string): boolean =>
  path === folder || path.startsWith(folder + sep);

/**
 * The folders a sandbox shares with this computer. The checkout, the other job repositories and
 * Alphonse itself are read-only. The job worktrees, the job state and the parts of `.git` a commit
 * writes are writable; the rest of `.git`, such as its config and hooks, is not. `locked` paths
 * stay read-only inside the job state. Nothing else on the computer is visible.
 */
export function sbxPlan(
  repos: string[],
  locked: string[],
  extra: { read: string[]; write: string[] },
): SbxPlan {
  const writable = [
    join(ROOT, ".worktrees"),
    STATE,
    ...repos.flatMap((repo) => GIT_WRITABLE.map((name) => join(repo, ".git", name))),
    ...extra.write,
  ];
  const readOnly = uniq([...repos, ...extra.read, ...locked]);
  const isSkillVisible = readOnly.some((folder) => isUnder(SKILL_DIR, folder));
  return {
    repos,
    writable: uniq(writable),
    readOnly: isSkillVisible ? readOnly : [...readOnly, SKILL_DIR],
  };
}

/** The `sbx create` path arguments for a plan. The first is the primary workspace. */
export const sbxPaths = ({ writable, readOnly }: SbxPlan): string[] => [
  ...writable,
  ...readOnly.map((path) => `${path}${READ_ONLY}`),
];

/** Where `tick sandbox` records what a sandbox was created with, read-only inside it. */
export const sbxRecordPath = (profile: string): string =>
  join(STATE, "sandbox", `sbx-${profile}.json`);

function recordedRepos(profile: string): string[] | null {
  const path = sbxRecordPath(profile);
  const record = existsSync(path) ? obj(readJson(path)) : {};
  return record["name"] === sbxName(profile) ? strs(record["repos"]) : null;
}

const callerNames = new WeakMap<Env, Set<string>>();

/**
 * `env` with `added` over it, for a command that may run in a Docker sandbox. It records that the
 * caller chose `added`, so {@link sbxCommand} passes those variables on even when the user's shell
 * already holds the same value. The record belongs to the returned object: spreading it into a new
 * one loses the record.
 */
export function withCallerEnv(env: Env, added: Env): Env {
  const merged = { ...env, ...added };
  callerNames.set(merged, new Set([...(callerNames.get(env) ?? []), ...Object.keys(added)]));
  return merged;
}

function passedOn(env: Env, tmp: string): string[] {
  const chosen = callerNames.get(env);
  const isCallers = (key: string, value?: string): boolean =>
    chosen?.has(key) || process.env[key] !== value;
  const set: Env = {
    ...Object.fromEntries(Object.entries(env).filter(([key, value]) => isCallers(key, value))),
    ALPHONSE_ROOT: ROOT,
    ALPHONSE_NO_WATCH: "1",
    [IN_SBX_VARIABLE]: "1",
    TMPDIR: tmp,
    [GIT_CEILING_VARIABLE]: tmp,
  };
  return Object.entries(set).flatMap(([key, value]) =>
    value === undefined || key === "ALPHONSE_HUMAN_KEY" ? [] : ["--env", `${key}=${value}`],
  );
}

/** The environment `sbx` itself runs with: no SSH agent, so a sandbox cannot sign with your keys. */
export function sbxClientEnv(env: Env = process.env): Env {
  const { SSH_AUTH_SOCK: _socket, ALPHONSE_HUMAN_KEY: _key, ...rest } = env;
  return rest;
}

export type SbxRun = { profile: string; argv: string[]; env: Env; tmp: string; repo: string };

/**
 * A command wrapped so that it runs inside the project's Docker sandbox, in the folder `sbx` is
 * started from. Only the variables the caller added to its own environment are passed on: those it
 * named with {@link withCallerEnv}, and any whose value differs from this process's own.
 *
 * @throws {Refused} when `sbx` is missing, when `tick sandbox` has not made this sandbox, or when
 * the job's repository was not shared with it. It never falls back to running on the computer.
 */
export function sbxCommand(
  { profile, argv, env, tmp, repo }: SbxRun,
  workdir = ROOT,
): { argv: string[]; env: Env } {
  if (!Bun.which(SBX_PROGRAM)) {
    die(
      `the project runs agents in Docker sandboxes and ${SBX_PROGRAM} is not on PATH. Install it: ${SBX_INSTALL}`,
      EXIT.blocked,
    );
  }
  const repos = recordedRepos(profile);
  need(
    repos,
    `this project has no Docker sandbox for ${profile} yet. Run \`${SBX_SETUP}\` once`,
    EXIT.blocked,
  );
  need(
    repos.includes(repo),
    `${repo} is not shared with the Docker sandbox. Run \`${SBX_SETUP}\` again to add it`,
    EXIT.blocked,
  );
  mkdirSync(tmp, { recursive: true });
  const [program = "", ...rest] = argv;
  const isHostPath = isAbsolute(program) && profile !== "checks";
  return {
    argv: [
      SBX_PROGRAM,
      "exec",
      "--interactive",
      "--no-progress",
      "--workdir",
      workdir,
      ...passedOn(env, tmp),
      sbxName(profile),
      isHostPath ? basename(program) : program,
      ...rest,
    ],
    env: sbxClientEnv(env),
  };
}
