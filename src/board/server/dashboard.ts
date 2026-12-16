import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { SKILL_DIR } from "../../job/state.ts";
import { BUNDLES, bundleHash, dashboardSourceHash } from "./dashboard-hash.ts";

export const DASH_DIR = join(SKILL_DIR, "dashboard");
export const DIST_DIR = join(DASH_DIR, "dist");
const BUILD_TIMEOUT_MS = 5000;
const NO_MTIME = 0n;

const mtimeNs = (path: string): bigint => statSync(path, { bigint: true }).mtimeNs;
const newestMtime = (paths: string[]): bigint =>
  paths.reduce((newest, path) => {
    const mtime = mtimeNs(path);
    return mtime > newest ? mtime : newest;
  }, NO_MTIME);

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

const distIsStale = (hash: string): boolean =>
  BUNDLES.some((name) => {
    const out = join(DIST_DIR, name);
    return !existsSync(out) || bundleHash(readFileSync(out, "utf8")) !== hash;
  });

const lastLine = (text: string): string => text.trim().split("\n").at(-1) ?? "";

let failedHash = "";
let rebuilding = false;
export function rebuildDashboard(): void {
  const canRebuild = !rebuilding && existsSync(join(SKILL_DIR, "node_modules", "react"));
  if (!canRebuild) {
    return;
  }
  rebuilding = true;
  const warn = (message: string): void =>
    console.error(`dashboard: ${message}; serving the last build`);
  try {
    const hash = dashboardSourceHash(SKILL_DIR);
    const needsRebuild = distIsStale(hash) && failedHash !== hash;
    if (!needsRebuild) {
      return;
    }
    failedHash = hash;
    const result = spawnSync(process.execPath, [join(SKILL_DIR, "scripts", "build-dashboard.ts")], {
      cwd: DASH_DIR,
      encoding: "utf8",
      timeout: BUILD_TIMEOUT_MS,
    });
    const buildFailed = result.error || result.status;
    if (buildFailed) {
      warn(`rebuild failed (${lastLine(result.stderr) || "no output"})`);
      return;
    }
    failedHash = "";
  } catch (error) {
    warn(`cannot compare sources with dist/ (${String(error)})`);
  } finally {
    rebuilding = false;
  }
}
