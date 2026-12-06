import { need } from "./errors.ts";

/** Run git. The human key never reaches a child, so a hook or alias cannot use it. */
export function git(
  args: string[],
  cwd: string,
  env: Record<string, string | undefined> = process.env,
) {
  const clean = { ...env };
  delete clean["ALPHONSE_HUMAN_KEY"];
  const r = Bun.spawnSync(["git", ...args], { cwd, env: clean, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
}

/** stdout of a git call that must succeed. A failed call must not read as "no files". */
export function gitOut(args: string[], cwd: string): string {
  const r = git(args, cwd);
  need(r.code === 0, `git ${args[0]} failed: ${r.stderr.trim().slice(-200)}`);
  return r.stdout;
}

/** The paths of a `-z` git listing. */
export function gitFiles(args: string[], cwd: string): string[] {
  return gitOut(args, cwd)
    .split("\0")
    .filter((f) => f);
}
