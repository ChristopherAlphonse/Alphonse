import { mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dir, "..", "dashboard");
const dist = join(dir, "dist");
const check = process.argv.includes("--check");
// A sibling of dist/ so the swap below is a same-filesystem rename.
const staging = mkdtempSync(join(dir, ".build-"));

// mermaid.html loads the frame script without type="module", so it must be a classic script.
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
      sourcemap: "inline",
      tsconfig: join(dir, "tsconfig.json"),
      throw: false,
    });
    for (const log of result.logs) {
      process.stderr.write(`${entry}: ${String(log)}\n`);
    }
    failed ||= !result.success;
  }
  // All or nothing: a failed build leaves the last good dist/ in place.
  if (!(failed || check)) {
    rmSync(dist, { recursive: true, force: true });
    renameSync(staging, dist);
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}

process.exit(failed ? 1 : 0);
