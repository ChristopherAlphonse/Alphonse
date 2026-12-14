import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { SKILL_DIR } from "../../job/state.ts";

export const DASH_DIR = join(SKILL_DIR, "dashboard");
export const DIST_DIR = join(DASH_DIR, "dist");
const BUILD_TIMEOUT_MS = 5000;
const NEVER_FAILED = 0n;

const mtimeNs = (path: string): bigint => statSync(path, { bigint: true }).mtimeNs;
const newestMtime = (paths: string[]): bigint =>
  paths.reduce((newest, path) => {
    const mtime = mtimeNs(path);
    return mtime > newest ? mtime : newest;
  }, NEVER_FAILED);

export function distStamp(): string {
  try {
    const files = [...new Bun.Glob("**/*.js").scanSync(DIST_DIR)]
      .map((file) => join(DIST_DIR, file))
      .concat(
        [...new Bun.Glob("*.css").scanSync(join(DASH_DIR, "styles"))].map((file) =>
          join(DASH_DIR, "styles", file),
        ),
        join(DASH_DIR, "index.html"),
      );
    return String(newestMtime(files));
  } catch {
    return "";
  }
}

const BUNDLES = ["app.js", "mermaid-frame.js"];

const distIsStale = (srcs: string[]): boolean => {
  const outs = BUNDLES.map((name) => join(DIST_DIR, name));
  if (!outs.every((out) => existsSync(out))) {
    return true;
  }
  const oldestOut = outs.map(mtimeNs).reduce((oldest, mtime) => (mtime < oldest ? mtime : oldest));
  return newestMtime(srcs) > oldestOut;
};

const lastLine = (text: string): string => text.trim().split("\n").at(-1) ?? "";

let failedAt = NEVER_FAILED;
let rebuilding = false;
/** Rebundle dist/ when a source is newer. The last good build is the fallback, so this never throws. */
export function rebuildDashboard(): void {
  if (rebuilding) {
    return;
  }
  rebuilding = true;
  const warn = (message: string): void =>
    console.error(`dashboard: ${message}; serving the last build`);
  try {
    const srcs = [...new Bun.Glob("**/*.ts").scanSync(DASH_DIR)]
      .filter((file) => !/^(dist|test)\/|\/test\//.test(file))
      .concat("tsconfig.json")
      .map((file) => join(DASH_DIR, file));
    const newest = newestMtime(srcs);
    if (!distIsStale(srcs) || failedAt === newest) {
      return;
    }
    failedAt = newest;
    const result = spawnSync(process.execPath, [join(SKILL_DIR, "scripts", "build-dashboard.ts")], {
      cwd: DASH_DIR,
      encoding: "utf8",
      timeout: BUILD_TIMEOUT_MS,
    });
    if (result.error || result.status) {
      warn(`rebuild failed (${lastLine(result.stderr) || "no output"})`);
      return;
    }
    failedAt = NEVER_FAILED;
  } catch (error) {
    warn(`cannot compare sources with dist/ (${String(error)})`);
  } finally {
    rebuilding = false;
  }
}
