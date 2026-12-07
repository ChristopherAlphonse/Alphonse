import { EXIT, need } from "./errors.ts";

export function git(
  args: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): { code: number; stdout: string; stderr: string } {
  const clean = { ...env };
  delete clean["ALPHONSE_HUMAN_KEY"];
  const r = Bun.spawnSync(["git", ...args], { cwd, env: clean, stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, stdout: r.stdout.toString(), stderr: r.stderr.toString() };
}

export function gitOut(args: readonly string[], cwd: string): string {
  const r = git(args, cwd);
  need(r.code === EXIT.ok, `git ${args[0]} failed: ${r.stderr.trim().slice(-200)}`);
  return r.stdout;
}

export function gitFiles(args: readonly string[], cwd: string): string[] {
  return gitOut(args, cwd)
    .split("\0")
    .filter((f) => f !== "");
}
