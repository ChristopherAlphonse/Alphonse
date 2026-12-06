// The TypeScript `tick`: every command. `bin/tick` hands these to it when
// ALPHONSE_IMPL=ts.
import { EXIT, Refused } from "../src/lib/errors.ts";
import { BLOCKED } from "../src/tick/policy.ts";
import { die, isHarness } from "../src/tick/env.ts";
import { cmdLoop, cmdRun, cmdStop } from "../src/tick/run.ts";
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

const USAGE =
  "usage: tick <harness> [--dry-run] | setup [harness] | alias | stop | check|install|print [harness] | loop [harness] [seconds] [--once] | list";

async function main(): Promise<void> {
  if (
    a.length >= 1 &&
    a.length <= 2 &&
    (cmd === "install" || cmd === "check" || cmd === "print")
  ) {
    const h = harnessFor(arg);
    (cmd === "install" ? cmdInstall : cmd === "check" ? cmdCheck : cmdPrint)(h);
  } else if (cmd === "alias" && a.length === 1) {
    cmdAlias();
  } else if (cmd === "stop" && a.length === 1) {
    await cmdStop();
  } else if (cmd === "setup" && a.length <= 2) {
    cmdSetup(arg);
  } else if (cmd === "loop") {
    const rest = a.slice(1);
    const given =
      rest[0] !== undefined && !/^\d+$/.test(rest[0]) && rest[0] !== "--once"
        ? rest.shift()
        : undefined;
    const nums = rest.filter((x) => x !== "--once");
    if (
      nums.length > 1 ||
      rest.filter((x) => x === "--once").length > 1 ||
      !nums.every((n) => /^\d+$/.test(n) && Number(n) > 0)
    ) {
      die("usage: tick loop [harness] [seconds] [--once]");
    }
    await cmdLoop(
      harnessFor(given),
      nums[0] ? Number(nums[0]) : 15,
      rest.includes("--once"),
    );
  } else if (cmd === "list" && a.length === 1) {
    // oxlint-disable-next-line no-console
    console.log(BLOCKED.map((b) => b.join(" ")).join("\n"));
  } else if (isHarness(cmd) && (a.length === 1 || arg === "--dry-run")) {
    await cmdRun(harnessFor(cmd), a.length === 2);
  } else {
    die(USAGE);
  }
}

try {
  await main();
} catch (e) {
  if (e instanceof Refused) {
    // oxlint-disable-next-line no-console
    console.error(`refused: ${e.message}`);
    process.exit(EXIT.blocked); // tick refuses with 2, also for a pipeline that bin/job would refuse with 1
  }
  throw e;
}
process.exit(EXIT.ok);
