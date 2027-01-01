import { join } from "node:path";
import { ProcessGone, procTable, terminate } from "./lib/compat.ts";
import { EXIT } from "./lib/errors.ts";
import { owningProject } from "./lib/root.ts";

const SETTLE_MS = 500;
const FIRST_USER_ARG = 2;
const BIN = join(import.meta.dir, "..", "bin");
const USAGE =
  "alphonse-stop [--all]: stop this project's alphonse board and loop, or every project's with --all.";
const BOARD_OR_LOOP = /alphonse[\\/]bin[\\/](board(\.ts)? watch|tick(\.ts)? loop)/i;
const [arg, ...extra] = process.argv.slice(FIRST_USER_ARG);

const running = (): number[] =>
  [...procTable()]
    .filter(([pid, row]) => pid !== process.pid && BOARD_OR_LOOP.test(row.command))
    .map(([pid]) => pid);

function stop(pid: number): void {
  try {
    terminate(pid);
  } catch (error) {
    if (!(error instanceof ProcessGone)) {
      throw error;
    }
  }
}

if (arg === "--all" && !extra.length) {
  const found = running();
  for (const pid of found) {
    stop(pid);
  }
  Bun.sleepSync(SETTLE_MS);
  const left = running();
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
  const env = { ...process.env, ALPHONSE_ROOT: owningProject(top || process.cwd()) };
  const codes = ["board", "tick"].map(
    (name) =>
      Bun.spawnSync([process.execPath, join(BIN, `${name}.ts`), "stop"], {
        env,
        stdout: "inherit",
        stderr: "inherit",
      }).exitCode ?? EXIT.fail,
  );
  process.exit(Math.max(...codes));
}
