import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { hostArgv } from "../../lib/compat.ts";
import { EXIT } from "../../lib/errors.ts";

const IS_WINDOWS = process.platform === "win32";
const EXECUTABLE = 0o755;
const HASH_CHARS = 12;

/** The POSIX shell on this computer: `/bin/sh`, or Git for Windows' `sh.exe`. */
export const [SH = "/bin/sh"] = hostArgv(["/bin/sh"]);

/** `sh -c script` with the host shell, for a `stage_command` or a spawn that must not depend on PATH. */
export const sh = (script: string, ...rest: string[]): string[] => [SH, "-c", script, ...rest];

/** PATH with `dir` first, joined the way this platform joins it. */
export const pathWith = (dir: string, path = process.env["PATH"] ?? ""): string =>
  `${dir}${delimiter}${path}`;

const LAUNCHER_SOURCE = `import { readFileSync } from "node:fs";
const script = process.execPath.replace(/\\.exe$/i, "");
const [first = ""] = readFileSync(script, "utf8").split("\\n");
const named = first.startsWith("#!") ? first.slice(2).trim() : "/bin/sh";
const interpreter = named === "/bin/sh" ? ${JSON.stringify(SH)} : named;
const run = Bun.spawnSync([interpreter, script, ...process.argv.slice(2)], { stdio: ["inherit", "inherit", "inherit"] });
process.exit(run.exitCode ?? 1);
`;

// Windows runs an extensionless script only through an .exe or a batch file, and Bun refuses to
// pass a batch file a prompt, so each fake CLI is a hard link to one compiled launcher that runs
// the script beside it with the interpreter its #! line names, sh.exe standing in for /bin/sh.
function windowsLauncher(): string {
  const hash = createHash("sha256").update(LAUNCHER_SOURCE).digest("hex").slice(0, HASH_CHARS);
  const launcher = join(tmpdir(), `alphonse-fake-cli-${hash}.exe`);
  if (existsSync(launcher)) {
    return launcher;
  }
  const work = mkdtempSync(join(tmpdir(), "alphonse-fake-cli-"));
  const source = join(work, "launcher.ts");
  writeFileSync(source, LAUNCHER_SOURCE);
  const built = join(work, "launcher.exe");
  const build = Bun.spawnSync([process.execPath, "build", "--compile", source, "--outfile", built]);
  if (build.exitCode !== 0) {
    throw new Error(`could not compile the fake CLI launcher: ${build.stderr.toString()}`);
  }
  renameSync(built, launcher);
  rmSync(work, { recursive: true, force: true });
  return launcher;
}

/**
 * Writes a fake CLI named `name` into `dir`, so a test can put `dir` first on PATH (see
 * {@link pathWith}) and the code under test finds it by bare name on every platform. `script` runs
 * with the host shell unless it starts with its own `#!` line, such as `#!${process.execPath}`.
 */
export function fakeCli(dir: string, name: string, script: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  writeFileSync(path, script.startsWith("#!") ? script : `#!/bin/sh\n${script}`, {
    mode: EXECUTABLE,
  });
  if (IS_WINDOWS) {
    rmSync(`${path}.exe`, { force: true });
    linkSync(windowsLauncher(), `${path}.exe`);
  }
  return path;
}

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
