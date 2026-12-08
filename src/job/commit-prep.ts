import { existsSync } from "node:fs";
import { join } from "node:path";

const COMMIT_HOOK_TIMEOUT_MS = 300_000;
const FAILURE_TAIL_CHARS = 400;

export function cleanCommitMessage(text: string): string {
  const lines = text.split("\n");
  while (lines.length && /^\s*(STATUS:.*)?$/.test(lines[0] ?? "")) {
    lines.shift();
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

export function hookDepsMissing(wt: string): boolean {
  return (
    existsSync(join(wt, ".githooks", "commit-msg")) &&
    existsSync(join(wt, "bun.lock")) &&
    !existsSync(join(wt, "node_modules", ".bin", "commitlint"))
  );
}

export function installHookDeps(wt: string): string | null {
  const env = { ...process.env };
  delete env["ALPHONSE_HUMAN_KEY"];
  const result = Bun.spawnSync(["bun", "install", "--frozen-lockfile", "--ignore-scripts"], {
    cwd: wt,
    env,
    stdout: "pipe",
    stderr: "pipe",
    timeout: COMMIT_HOOK_TIMEOUT_MS,
  });
  return result.exitCode === 0
    ? null
    : (result.stdout.toString() + result.stderr.toString()).trim().slice(-FAILURE_TAIL_CHARS);
}
