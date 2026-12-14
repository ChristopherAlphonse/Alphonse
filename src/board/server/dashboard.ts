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
/**
 * Rebundle dist/ when it no longer matches the sources. Only a checkout with node_modules can
 * bundle; an installed skill has none and serves the committed dist/, so this never throws.
 */
export function rebuildDashboard(): void {
  if (rebuilding || !existsSync(join(SKILL_DIR, "node_modules", "react"))) {
    return;
  }
  rebuilding = true;
  const warn = (message: string): void =>
    console.error(`dashboard: ${message}; serving the last build`);
  try {
    const hash = dashboardSourceHash(SKILL_DIR);
    if (!distIsStale(hash) || failedHash === hash) {
      return;
    }
    failedHash = hash;
    const result = spawnSync(process.execPath, [join(SKILL_DIR, "scripts", "build-dashboard.ts")], {
      cwd: DASH_DIR,
      encoding: "utf8",
      timeout: BUILD_TIMEOUT_MS,
    });
    if (result.error || result.status) {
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
