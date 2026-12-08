// Erases types from each dashboard/<name>.ts into dashboard/dist/<name>.js. `--check` fails on a stale, missing or orphan dist file.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(import.meta.dir, "..", "dashboard");
const dist = join(dir, "dist");
const check = process.argv.includes("--check");
const sources = readdirSync(dir)
  .filter((file) => file.endsWith(".ts"))
  .toSorted();
const transpiler = new Bun.Transpiler({ loader: "ts", trimUnusedImports: false });
const outputs = new Map<string, string>();
let failed = false;

for (const file of sources) {
  try {
    outputs.set(
      file.replace(/\.ts$/, ".js"),
      `// Generated from ${file} by scripts/build-dashboard.ts. Do not edit.\n${transpiler.transformSync(readFileSync(join(dir, file), "utf8"))}`,
    );
  } catch (err) {
    process.stderr.write(`${file}: cannot strip types: ${String(err)}\n`);
    failed = true;
  }
}

// All or nothing: a failed transform leaves dist/ as it was.
if (!failed) {
  if (!check) {
    mkdirSync(dist, { recursive: true });
  }
  for (const [name, output] of outputs) {
    const target = join(dist, name);
    const current = existsSync(target) ? readFileSync(target, "utf8") : null;
    if (current === output) {
      continue;
    }
    if (check) {
      process.stderr.write(
        `${target} is ${current === null ? "missing" : "stale"}. Run: bun scripts/build-dashboard.ts\n`,
      );
      failed = true;
    } else {
      writeFileSync(target, output);
    }
  }
}

const built = new Set(sources.map((file) => file.replace(/\.ts$/, ".js")));
for (const name of existsSync(dist)
  ? readdirSync(dist)
      .filter((file) => file.endsWith(".js"))
      .toSorted()
  : []) {
  if (!built.has(name)) {
    process.stderr.write(`dist/${name} has no ${name.replace(/\.js$/, ".ts")}\n`);
    failed = true;
  }
}

process.exit(failed ? 1 : 0);
