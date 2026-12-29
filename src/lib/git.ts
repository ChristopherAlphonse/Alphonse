import { EXIT, die, need } from "./errors.ts";
import { hostGitArgs, hostGitEnv } from "./host-git.ts";

// Every call is local (no fetch or push), so two minutes only trips on a hung git, such as one waiting on a lock.
const GIT_TIMEOUT_MS = 120_000;

const MS_PER_SECOND = 1000;
const STDERR_TAIL_CHARS = 200;

/**
 * Runs one local git command and returns its output. No hook runs: see {@link hostGitEnv}.
 *
 * @throws {Refused} when it takes over two minutes, when it is killed, or when the folder's git link was tampered with.
 */
export function git(
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { code: number; stdout: string; stderr: string } {
  const safeEnv = hostGitEnv(cwd, env);
  const result = Bun.spawnSync(["git", ...hostGitArgs(args, cwd, safeEnv)], {
    cwd,
    env: safeEnv,
    stdout: "pipe",
    stderr: "pipe",
    timeout: GIT_TIMEOUT_MS,
  });
  // A killed git has no real exit code; reporting one would read as "no changes" to `diff --quiet` callers.
  if (result.exitedDueToTimeout) {
    const [subcommand] = args;
    die(`git ${subcommand} timed out after ${GIT_TIMEOUT_MS / MS_PER_SECOND}s`);
  }
  if (result.exitCode === null) {
    const [subcommand] = args;
    die(`git ${subcommand} was killed by ${result.signalCode ?? "a signal"}`);
  }
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

export function gitOut(args: readonly string[], cwd: string): string {
  const result = git(args, cwd);
  const [subcommand] = args;
  need(
    result.code === EXIT.ok,
    `git ${subcommand} failed: ${result.stderr.trim().slice(-STDERR_TAIL_CHARS)}`,
  );
  return result.stdout;
}

export function gitFiles(args: readonly string[], cwd: string): string[] {
  return gitOut(args, cwd)
    .split("\0")
    .filter((file) => file !== "");
}
