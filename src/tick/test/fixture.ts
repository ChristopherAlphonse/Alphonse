import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXIT } from "../../lib/errors.ts";

export const SRC = join(import.meta.dir, "..", "..");
const TICK_BIN = join(SRC, "..", "bin", "tick.ts");
const JOB_BIN = join(SRC, "..", "bin", "job.ts");

export type Result = { code: number; out: string; err: string };

const result = (run: { exitCode: number | null; stdout: Buffer; stderr: Buffer }): Result => ({
  code: run.exitCode ?? EXIT.fail,
  out: run.stdout.toString(),
  err: run.stderr.toString(),
});

/** A temp project, as a git repo when `git` is set, with config.json naming the harness when one is given. */
export function makeRoot(opts: { harness?: string; git?: boolean } = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "alphonse-tick-")));
  if (opts.git) {
    for (const args of [
      ["init", "-q", "-b", "main"],
      ["config", "user.email", "t@e.invalid"],
      ["config", "user.name", "T"],
    ]) {
      Bun.spawnSync(["git", ...args], { cwd: root });
    }
  }
  if (opts.harness) {
    writeConfig(root, { harness: opts.harness });
  }
  return root;
}

export const removeRoot = (root: string): void => rmSync(root, { recursive: true, force: true });

/**
 * Writes `.planning/alphonse/config.json`. The agent sandbox is off unless `config` sets a
 * `sandbox` block, so a test with a fake CLI passes the same whether or not the host has `srt`.
 * A test of the sandbox itself passes `sandbox: {}` to get the default, which is on.
 */
export function writeConfig(root: string, config: Record<string, unknown>): void {
  mkdirSync(join(root, ".planning", "alphonse"), { recursive: true });
  writeFileSync(
    join(root, ".planning", "alphonse", "config.json"),
    JSON.stringify({ sandbox: { enabled: false }, ...config }),
  );
}

const env = (root: string, extra: Record<string, string>) => ({
  ...process.env,
  ALPHONSE_STAGE: undefined,
  ALPHONSE_ROOT: root,
  ALPHONSE_NO_WATCH: "1",
  ALPHONSE_NO_SETUP: "1",
  ...extra,
});

export const tick = (root: string, args: string[], extra: Record<string, string> = {}): Result =>
  result(
    Bun.spawnSync([process.execPath, TICK_BIN, ...args], { cwd: root, env: env(root, extra) }),
  );

export const jobCli = (root: string, args: string[]): Result =>
  result(Bun.spawnSync([process.execPath, JOB_BIN, ...args], { cwd: root, env: env(root, {}) }));

/**
 * Runs `body` in a fresh process whose project root is `root` (tick modules read the root once, at import).
 * `${SRC}`-relative paths go through `src("tick/core/env.ts")`; the body prints its answer as JSON on its last line.
 */
export function inRoot(root: string, body: string, extra: Record<string, string> = {}): Result {
  return result(
    Bun.spawnSync([process.execPath, "-e", body], { cwd: root, env: env(root, extra) }),
  );
}

export const src = (rel: string): string => JSON.stringify(join(SRC, rel));

export function answer(run: Result): ReturnType<typeof JSON.parse> {
  if (run.code !== 0) {
    throw new Error(`subprocess failed (${run.code}): ${run.err}`);
  }
  return JSON.parse(run.out.trim().split("\n").at(-1) ?? "null");
}
