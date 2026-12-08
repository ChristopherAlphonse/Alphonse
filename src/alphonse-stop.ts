// alphonse-stop [--all]: stop this project's alphonse board and loop, or every project's with --all.
// `tick setup` links bin/alphonse-stop into ~/.local/bin. It works from any folder inside a project.
import { join } from "node:path";
import { EXIT } from "./lib/errors.ts";

const SETTLE_MS = 500;
const BIN = join(import.meta.dir, "..", "bin");
const USAGE =
  "alphonse-stop [--all]: stop this project's alphonse board and loop, or every project's with --all.";
const [arg, ...extra] = process.argv.slice(2);

if (process.platform === "win32") {
  // shortcut: no process table or taskkill port yet, port with src/lib/compat in Phase 2
  console.error("alphonse-stop is not ported to Windows yet");
  process.exit(EXIT.fail);
}

if (arg === "--all" && !extra.length) {
  const pids = (name: string): number[] =>
    Bun.spawnSync(["pgrep", "-if", `alphonse/bin/${name}`])
      .stdout.toString()
      .split("\n")
      .filter(Boolean)
      .map(Number);
  const targets = ["board(\\.ts)? watch", "tick(\\.ts)? loop"];
  const found = targets.flatMap(pids);
  for (const name of targets) {
    Bun.spawnSync(["pkill", "-if", `alphonse/bin/${name}`]);
  }
  Bun.sleepSync(SETTLE_MS);
  const left = targets.flatMap(pids);
  let summary = "alphonse: nothing was running";
  if (left.length) {
    summary = `alphonse: ${left.length} process(es) still running: ${left.join(" ")}`;
  } else if (found.length) {
    summary = `alphonse: stopped ${found.length} board/loop process(es)`;
  }
  console.log(summary);
  process.exit(left.length ? EXIT.fail : EXIT.ok);
} else if (arg !== undefined) {
  console.error(USAGE);
  process.exit(EXIT.fail);
} else {
  const top = Bun.spawnSync(["git", "rev-parse", "--show-toplevel"]).stdout.toString().trim();
  const env = { ...process.env, ALPHONSE_ROOT: top || process.cwd() };
  const codes = ["board", "tick"].map(
    (name) =>
      Bun.spawnSync([process.execPath, join(BIN, `${name}.ts`), "stop"], {
        env,
        stdout: "inherit",
        stderr: "inherit",
      }).exitCode,
  );
  process.exit(Math.max(...codes));
}
