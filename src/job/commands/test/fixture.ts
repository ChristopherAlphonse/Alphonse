import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXIT } from "../../../lib/errors.ts";

const SRC = join(import.meta.dir, "..", "..", "..");
const JOB_BIN = join(SRC, "..", "bin", "job.ts");

export type Result = { code: number; out: string; err: string };

export function makeRoot(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "alphonse-cmd-")));
  const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: root });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@e.invalid");
  git("config", "user.name", "T");
  writeFileSync(join(root, "a.ts"), "export {};\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  return root;
}

export const removeRoot = (root: string): void => rmSync(root, { recursive: true, force: true });

const env = (root: string, extra: Record<string, string>) => ({
  ...process.env,
  ALPHONSE_ROOT: root,
  ALPHONSE_NO_WATCH: "1",
  ALPHONSE_NO_SETUP: "1",
  ...extra,
});

const result = (run: { exitCode: number | null; stdout: Buffer; stderr: Buffer }): Result => ({
  code: run.exitCode ?? EXIT.fail,
  out: run.stdout.toString(),
  err: run.stderr.toString(),
});

export const job = (root: string, args: string[], extra: Record<string, string> = {}): Result =>
  result(Bun.spawnSync([process.execPath, JOB_BIN, ...args], { cwd: root, env: env(root, extra) }));

/** Runs `body` in a fresh process with the state module's human flag set, as the board does for a click. */
export function asHuman(root: string, body: string): Result {
  const code = `
    import { asHuman } from ${JSON.stringify(join(SRC, "job", "state.ts"))};
    import { cmdApprove } from ${JSON.stringify(join(SRC, "job", "commands", "approve.ts"))};
    import { cmdRestoreAudit } from ${JSON.stringify(join(SRC, "job", "commands", "restore-audit.ts"))};
    import { integrityProblems } from ${JSON.stringify(join(SRC, "job", "logic", "integrity.ts"))};
    import { enforce } from ${JSON.stringify(join(SRC, "job", "logic", "enforce.ts"))};
    import { audit as writeAudit } from ${JSON.stringify(join(SRC, "lib", "time.ts"))};
    import { loadJob, STATE } from ${JSON.stringify(join(SRC, "job", "state.ts"))};
    import { cmdArchiveFinished, cmdRetry, cmdUnblock } from ${JSON.stringify(join(SRC, "job", "commands", "cleanup.ts"))};
    asHuman(() => { ${body} });
  `;
  return result(Bun.spawnSync([process.execPath, "-e", code], { cwd: root, env: env(root, {}) }));
}

export function setChatKey(root: string, key: string): void {
  mkdirSync(join(root, ".planning", "alphonse"), { recursive: true });
  writeFileSync(
    join(root, ".planning", "alphonse", "chat.sha256"),
    `${createHash("sha256").update(key).digest("hex")}\n`,
  );
}

export const jobDir = (root: string, id: string): string =>
  join(root, ".planning", "alphonse", "jobs", id);

export const readJob = (root: string, id: string) =>
  JSON.parse(readFileSync(join(jobDir(root, id), "job.json"), "utf8"));

export function patchJob(root: string, id: string, patch: Record<string, unknown>): void {
  const path = join(jobDir(root, id), "job.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), ...patch }));
}
