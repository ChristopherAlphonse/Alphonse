import { chmodSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  BUNDLES,
  bundleBanner,
  bundleHash,
  dashboardSourceHash,
} from "../src/board/server/dashboard-hash.ts";

const root = join(import.meta.dir, "..");
const dir = join(root, "dashboard");
const dist = join(dir, "dist");
const check = process.argv.includes("--check");
const READABLE_DIR = 0o755;
const staging = mkdtempSync(join(dir, ".build-"));
const hash = dashboardSourceHash(root);

// mermaid.html loads mermaid-frame.js without type="module", so it stays an IIFE.
const bundles: { entry: string; format: "esm" | "iife" }[] = [
  { entry: "app.ts", format: "esm" },
  { entry: "mermaid-frame.ts", format: "iife" },
];

let failed = false;
try {
  for (const { entry, format } of bundles) {
    const result = await Bun.build({
      entrypoints: [join(dir, entry)],
      outdir: staging,
      target: "browser",
      format,
      naming: "[name].js",
      minify: true,
      banner: bundleBanner(hash),
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      tsconfig: join(dir, "tsconfig.json"),
      throw: false,
    });
    for (const log of result.logs) {
      process.stderr.write(`${entry}: ${String(log)}\n`);
    }
    failed ||= !result.success;
  }
  if (check) {
    for (const name of BUNDLES) {
      const committed = join(dist, name);
      const isCurrent =
        existsSync(committed) && bundleHash(readFileSync(committed, "utf8")) === hash;
      if (!isCurrent) {
        process.stderr.write(
          `dashboard/dist/${name} does not match dashboard/ sources. Run: bun run dashboard:build\n`,
        );
        failed = true;
      }
    }
  } else if (!failed) {
    chmodSync(staging, READABLE_DIR);
    rmSync(dist, { recursive: true, force: true });
    renameSync(staging, dist);
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}

process.exit(failed ? 1 : 0);
