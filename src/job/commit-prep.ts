import { existsSync } from "node:fs";
import { join } from "node:path";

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
  const r = Bun.spawnSync(["bun", "install", "--frozen-lockfile", "--ignore-scripts"], {
    cwd: wt,
    env,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 300_000,
  });
  return r.exitCode === 0 ? null : (r.stdout.toString() + r.stderr.toString()).trim().slice(-400);
}
