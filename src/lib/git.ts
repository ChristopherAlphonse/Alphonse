import { EXIT, need } from "./errors.ts";

export function git(
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { code: number; stdout: string; stderr: string } {
  const clean = { ...env };
  delete clean["ALPHONSE_HUMAN_KEY"];
  const result = Bun.spawnSync(["git", ...args], {
    cwd,
    env: clean,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

export function gitOut(args: readonly string[], cwd: string): string {
  const result = git(args, cwd);
  need(result.code === EXIT.ok, `git ${args[0]} failed: ${result.stderr.trim().slice(-200)}`);
  return result.stdout;
}

export function gitFiles(args: readonly string[], cwd: string): string[] {
  return gitOut(args, cwd)
    .split("\0")
    .filter((file) => file !== "");
}
