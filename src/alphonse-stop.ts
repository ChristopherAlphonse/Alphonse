// alphonse-stop [--all]: stop this project's alphonse board and loop, or every project's with --all.
// `tick setup` links bin/alphonse-stop into ~/.local/bin. It works from any folder inside a project.
import { join } from "node:path";

const BIN = join(import.meta.dir, "..", "bin");
const USAGE =
  "alphonse-stop [--all]: stop this project's alphonse board and loop, or every project's with --all.";
const [arg, ...extra] = process.argv.slice(2);

if (process.platform === "win32") {
  // shortcut: no process table or taskkill port yet, port with src/lib/compat in Phase 2
  console.error("alphonse-stop is not ported to Windows yet");
  process.exit(1);
}

if (arg === "--all" && !extra.length) {
  for (const name of ["board watch", "tick(\\.ts)? loop"]) {
    Bun.spawnSync(["pkill", "-if", `alphonse/bin/${name}`]);
  }
  console.log("alphonse: stopped every board and loop");
} else if (arg !== undefined) {
  console.error(USAGE);
  process.exit(1);
} else {
  const top = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"]).stdout.toString().trim();
  const env = { ...process.env, ALPHONSE_ROOT: top || process.cwd() };
  const codes = ["board", "tick"].map(
    (n) =>
      Bun.spawnSync([process.execPath, join(BIN, `${n}.ts`), "stop"], {
        env,
        stdout: "inherit",
        stderr: "inherit",
      }).exitCode,
  );
  process.exit(Math.max(...codes));
}
