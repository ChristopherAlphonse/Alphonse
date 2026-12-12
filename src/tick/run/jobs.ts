import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { POLICY_DIR, ROOT, die } from "../core/env.ts";

const QUEUE_ERROR_CHARS = 200;
const JOB_SCRIPT = join(POLICY_DIR, "bin", "job.ts");
const jobEnv = { ...process.env, ALPHONSE_ROOT: ROOT, ALPHONSE_NO_WATCH: "1" };

export function jobCommand(...args: string[]): { code: number; out: string; err: string } {
  const result = Bun.spawnSync([process.execPath, JOB_SCRIPT, ...args], {
    cwd: ROOT,
    env: jobEnv,
  });
  return { code: result.exitCode, out: result.stdout.toString(), err: result.stderr.toString() };
}

export function queueRows(): string[][] {
  const result = jobCommand("queue");
  if (result.code) {
    die(`job queue failed: ${result.err.trim().slice(-QUEUE_ERROR_CHARS)}`);
  }
  return result.out
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => line.split("\t"));
}

export function jobsFingerprint(): string {
  const hash = createHash("sha256");
  const jobs = join(ROOT, ".planning", "alphonse", "jobs");
  for (const dir of existsSync(jobs) ? readdirSync(jobs).sort() : []) {
    const jobFile = join(jobs, dir, "job.json");
    if (existsSync(jobFile)) {
      hash.update(readFileSync(jobFile));
    }
  }
  return hash.digest("hex");
}
