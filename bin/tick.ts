// The TypeScript `tick`: install, check, print, list, setup and alias. `bin/tick` hands these to it when
// ALPHONSE_IMPL=ts. The loop, run and stop commands still run in Python (they need locking and process control).
import { Refused } from "../src/lib/errors.ts";
import { BLOCKED } from "../src/tick/policy.ts";
import { TICK } from "../src/tick/env.ts";
import {
  cmdAlias,
  cmdCheck,
  cmdInstall,
  cmdPrint,
  cmdSetup,
  harnessFor,
} from "../src/tick/install.ts";

const a = process.argv.slice(2);
const [cmd, arg] = a;

try {
  if (a.length >= 1 && a.length <= 2 && (cmd === "install" || cmd === "check" || cmd === "print")) {
    const h = harnessFor(arg);
    (cmd === "install" ? cmdInstall : cmd === "check" ? cmdCheck : cmdPrint)(h);
  } else if (cmd === "alias" && a.length === 1) {
    cmdAlias();
  } else if (cmd === "setup" && a.length <= 2) {
    cmdSetup(arg);
  } else if (cmd === "list" && a.length === 1) {
    console.log(BLOCKED.map((b) => b.join(" ")).join("\n"));
  } else {
    // Everything else stays Python until the loop is ported.
    const env = { ...process.env };
    delete env["ALPHONSE_IMPL"];
    process.exit(
      Bun.spawnSync(["python3", TICK, ...a], {
        env,
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      }).exitCode,
    );
  }
} catch (e) {
  if (e instanceof Refused) {
    console.error(`refused: ${e.message}`);
    process.exit(2); // tick refuses with 2, also for a pipeline that bin/job would refuse with 1
  }
  throw e;
}
