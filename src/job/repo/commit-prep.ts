import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type AgentCommand, stopSandbox } from "../sandbox.ts";

const COMMIT_HOOK_TIMEOUT_MS = 300_000;
const FAILURE_TAIL_CHARS = 400;

const TITLE_LINE = /^Title:[ \t]*(?<title>\S.*)$/m;
const WHOLLY_IN_BACKTICKS = /^`(?<inner>[^`]+)`$/;

/** The text of the first `Title:` line, or "" when there is none. Backticks around the whole title are dropped, because agents add them and they would show in the commit and the PR. */
export function titleIn(text: string): string {
  const title = TITLE_LINE.exec(text)?.groups?.["title"]?.trim() ?? "";
  return WHOLLY_IN_BACKTICKS.exec(title)?.groups?.["inner"]?.trim() ?? title;
}

export function commitTitle(prBody: string): string {
  return existsSync(prBody) ? titleIn(readFileSync(prBody, "utf8")) : "";
}

export function hookDepsMissing(wt: string): boolean {
  return (
    existsSync(join(wt, ".githooks", "commit-msg")) &&
    existsSync(join(wt, "bun.lock")) &&
    !existsSync(join(wt, "node_modules", ".bin", "commitlint"))
  );
}

/**
 * Runs a sandboxed command in a job's worktree while the user waits for a commit, and returns null
 * when it worked or the end of its output when it did not.
 */
export function runBeforeCommit(command: AgentCommand, wt: string): string | null {
  const result = Bun.spawnSync(command.argv, {
    cwd: wt,
    env: command.env,
    stdout: "pipe",
    stderr: "pipe",
    timeout: COMMIT_HOOK_TIMEOUT_MS,
  });
  if (result.exitedDueToTimeout) {
    stopSandbox(command);
  }
  return result.exitCode === 0
    ? null
    : (result.stdout.toString() + result.stderr.toString()).trim().slice(-FAILURE_TAIL_CHARS);
}
