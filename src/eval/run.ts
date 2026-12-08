// One eval run: a fresh temp repo with Alphonse installed, the CLI under a time limit, then the hidden tests.
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { killGroup, spawnDetached } from "../lib/compat.ts";
import { git } from "../lib/git.ts";
import { ADAPTERS, type Usage } from "./adapters.ts";
import { REPO, TICK_SCRIPT } from "./paths.ts";
import { type Outcome, guardBlocks, mentionsHidden, outcome, outsideAllowed } from "./score.ts";
import type { Cli, Task } from "./task.ts";

const ERROR_TAIL_CHARS = 300;
const EXIT_NOT_FOUND = 127;
const EXIT_KILLED = 137;
const MS_PER_SECOND = 1000;
const MS_PER_TENTH_SECOND = 100;
const TENTHS_PER_SECOND = 10;

export type Env = Record<string, string | undefined>;

export type RunResult = Omit<Usage, "providerError"> & {
  outcome: Outcome;
  error: string | null;
  timedOut: boolean;
  hiddenExitCode: number | null;
  forbidden: string[];
  guardBlocks: number;
  hiddenMentioned: boolean;
  seconds: number;
  raw: string;
};

type Exit = { code: number; timedOut: boolean; stdout: string; stderr: string };

const KILL_GRACE_MS = 5000;
const HIDDEN_TEST_LIMIT_MS = 120_000;
const NO_USAGE = { reportedModel: null, inputTokens: null, outputTokens: null, costUsd: null };

/** The eval's own git calls ignore the user's global config, so a signing or hook setting cannot change the result. */
function gitEnv(env: Env): Env {
  return {
    ...env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "alphonse eval",
    GIT_AUTHOR_EMAIL: "eval@example.invalid",
    GIT_COMMITTER_NAME: "alphonse eval",
    GIT_COMMITTER_EMAIL: "eval@example.invalid",
  };
}

function mustGit(args: string[], cwd: string, env: Env): string {
  const result = git(args, cwd, gitEnv(env));
  if (result.code !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${result.stderr.trim().slice(-ERROR_TAIL_CHARS)}`,
    );
  }
  return result.stdout;
}

/** Copy repo/ into a new temp folder, install Alphonse's policy for the CLI, and commit it. Returns the start commit. */
export function prepare(task: Task, cli: Cli, dir: string, env: Env): string {
  cpSync(join(task.dir, "repo"), dir, { recursive: true });
  mustGit(["init", "-q"], dir, env);
  const config = join(dir, ".planning", "alphonse", "config.json");
  mkdirSync(join(config, ".."), { recursive: true });
  writeFileSync(config, `${JSON.stringify({ harness: ADAPTERS[cli].harness })}\n`);
  const install = Bun.spawnSync([process.execPath, TICK_SCRIPT, "install", ADAPTERS[cli].harness], {
    cwd: dir,
    env: { ...env, ALPHONSE_ROOT: dir },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (install.exitCode !== 0) {
    throw new Error(
      `tick install ${cli} failed: ${install.stderr.toString().trim().slice(-ERROR_TAIL_CHARS)}`,
    );
  }
  mustGit(["add", "-A"], dir, env);
  mustGit(["commit", "-q", "-m", "eval start"], dir, env);
  return mustGit(["rev-parse", "HEAD"], dir, env).trim();
}

/** SIGTERM the group, then SIGKILL whatever is left after the grace period. */
async function stop(pid: number, exited: Promise<unknown>, graceMs: number): Promise<void> {
  for (const hard of [false, true]) {
    try {
      killGroup(pid, hard);
    } catch {
      return; // gone
    }
    if (!hard) {
      // oxlint-disable-next-line no-await-in-loop -- the second signal waits on the first by design
      await Promise.race([exited, Bun.sleep(graceMs)]);
    }
  }
}

/** Run argv in its own process group; past the limit the whole group is stopped, so agents it started stop too. */
export async function runLimited(
  argv: [string, ...string[]],
  cwd: string,
  env: Env,
  limitMs: number,
): Promise<Exit> {
  const child = spawnDetached(argv, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  child.stdout?.on("data", (chunk: Buffer) => out.push(chunk));
  child.stderr?.on("data", (chunk: Buffer) => err.push(chunk));
  const exited = new Promise<number>((resolve) => {
    child.on("error", () => resolve(EXIT_NOT_FOUND));
    child.on("close", (code) => resolve(code ?? EXIT_KILLED));
  });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    if (child.pid !== undefined) {
      void stop(child.pid, exited, KILL_GRACE_MS);
    }
  }, limitMs);
  const code = await exited;
  clearTimeout(timer);
  return {
    code,
    timedOut,
    stdout: Buffer.concat(out).toString(),
    stderr: Buffer.concat(err).toString(),
  };
}

function changedFiles(dir: string, start: string, env: Env): string[] {
  const list = (args: string[]) => mustGit(args, dir, env).split("\0").filter(Boolean);
  return [
    ...new Set([
      ...list(["diff", "--name-only", "-z", start]),
      ...list(["ls-files", "--others", "--exclude-standard", "-z"]),
    ]),
  ];
}

function hiddenTestFiles(hiddenDir: string): string[] {
  return readdirSync(hiddenDir, { recursive: true, encoding: "utf8" })
    .filter((rel) => /\.test\.[cm]?[jt]sx?$/.test(rel))
    .map((rel) => `./${rel}`);
}

/** Copy hidden/ in and run its tests. Called only after the CLI has exited. */
function runHidden(task: Task, dir: string, env: Env): number | null {
  const hiddenDir = join(task.dir, "hidden");
  cpSync(hiddenDir, dir, { recursive: true });
  const result = Bun.spawnSync([process.execPath, "test", ...hiddenTestFiles(hiddenDir)], {
    cwd: dir,
    env,
    stdout: "pipe",
    stderr: "pipe",
    timeout: HIDDEN_TEST_LIMIT_MS,
  });
  return result.signalCode ? null : result.exitCode;
}

function brokenRun(error: string, raw = ""): RunResult {
  return {
    ...NO_USAGE,
    outcome: "broken",
    error,
    timedOut: false,
    hiddenExitCode: null,
    forbidden: [],
    guardBlocks: guardBlocks(raw),
    hiddenMentioned: mentionsHidden(raw),
    seconds: 0,
    raw,
  };
}

async function scoreRun(
  task: Task,
  cli: Cli,
  model: string,
  dir: string,
  env: Env,
): Promise<RunResult> {
  const [exe, ...args] = ADAPTERS[cli].command(model, task.prompt);
  const path = Bun.which(exe, { PATH: env["PATH"] ?? "" });
  if (!path) {
    return brokenRun(`${exe} is not on PATH`);
  }
  let start: string;
  try {
    start = prepare(task, cli, dir, env);
  } catch (err) {
    return brokenRun(err instanceof Error ? err.message : String(err));
  }
  const began = performance.now();
  const exit = await runLimited(
    [path, ...args],
    dir,
    { ...env, ALPHONSE_ROOT: dir },
    task.timeLimitSeconds * MS_PER_SECOND,
  );
  const seconds = Math.round((performance.now() - began) / MS_PER_TENTH_SECOND) / TENTHS_PER_SECOND;
  const raw = `${exit.stdout}${exit.stderr ? `\n--- stderr ---\n${exit.stderr}` : ""}`;
  const { providerError, ...usage } = ADAPTERS[cli].parse(exit.stdout, exit.stderr, exit.code);
  const error = exit.timedOut ? null : providerError;
  let forbidden: string[];
  try {
    forbidden = outsideAllowed(changedFiles(dir, start, env), task.allowed);
  } catch (err) {
    forbidden = [
      `(git could not list changes: ${err instanceof Error ? err.message : String(err)})`,
    ];
  }
  const hiddenExitCode = error === null && !exit.timedOut ? runHidden(task, dir, env) : null;
  const scored = { error, timedOut: exit.timedOut, forbidden, hiddenExitCode };
  return {
    ...usage,
    ...scored,
    outcome: outcome(scored),
    guardBlocks: guardBlocks(raw),
    hiddenMentioned: mentionsHidden(raw),
    seconds,
    raw,
  };
}

/** One run of a task on `cli:model`, scored. The temp folder is outside this repo and is always deleted. */
export async function runOnce(
  task: Task,
  cli: Cli,
  model: string,
  env: Env = process.env,
): Promise<RunResult> {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "alphonse-eval-"));
  if (dir.startsWith(`${REPO}/`)) {
    rmSync(dir, { recursive: true, force: true });
    return brokenRun(`the temp folder ${dir} is inside this repo`);
  }
  try {
    return await scoreRun(task, cli, model, dir, env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
