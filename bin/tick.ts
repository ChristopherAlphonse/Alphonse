import { EXIT, Refused } from "../src/lib/errors.ts";
import { BLOCKED } from "../src/tick/core/policy.ts";
import { die, isHarness } from "../src/tick/core/env.ts";
import { harnessFor } from "../src/tick/install/harness.ts";
import { cmdCheck, cmdInstall, cmdPrint } from "../src/tick/install/policy.ts";
import { cmdSetup } from "../src/tick/install/setup.ts";
import { cmdAlias } from "../src/tick/install/shell-setup.ts";
import { cmdLoop } from "../src/tick/run/loop.ts";
import { cmdRun } from "../src/tick/run/once.ts";
import { cmdStop } from "../src/tick/run/stop.ts";

const args = process.argv.slice(2);
const MAX_TICK_ARGS = 2;
const [cmd, arg] = args;
const DEFAULT_LOOP_SECONDS = 15;

const USAGE =
  "usage: tick <harness> [--dry-run] | setup [harness] | alias | stop | check|install|print [harness] | loop [harness] [seconds] [--once] | list";

async function main(): Promise<void> {
  if (
    args.length >= 1 &&
    args.length <= MAX_TICK_ARGS &&
    (cmd === "install" || cmd === "check" || cmd === "print")
  ) {
    const harness = harnessFor(arg);
    if (cmd === "install") {
      cmdInstall(harness);
    } else if (cmd === "check") {
      cmdCheck(harness);
    } else {
      cmdPrint(harness);
    }
  } else if (cmd === "alias" && args.length === 1) {
    cmdAlias();
  } else if (cmd === "stop" && args.length === 1) {
    await cmdStop();
  } else if (cmd === "setup" && args.length <= MAX_TICK_ARGS) {
    cmdSetup(arg);
  } else if (cmd === "loop") {
    const rest = args.slice(1);
    const [firstWord] = rest;
    const given =
      firstWord !== undefined && !/^\d+$/.test(firstWord) && firstWord !== "--once"
        ? rest.shift()
        : undefined;
    const nums = rest.filter((word) => word !== "--once");
    if (
      nums.length > 1 ||
      rest.filter((word) => word === "--once").length > 1 ||
      !nums.every((num) => /^\d+$/.test(num) && Number(num) > 0)
    ) {
      die("usage: tick loop [harness] [seconds] [--once]");
    }
    const [seconds] = nums;
    await cmdLoop(
      harnessFor(given),
      seconds ? Number(seconds) : DEFAULT_LOOP_SECONDS,
      rest.includes("--once"),
    );
  } else if (cmd === "list" && args.length === 1) {
    console.log(BLOCKED.map((entry) => entry.join(" ")).join("\n"));
  } else if (isHarness(cmd) && (args.length === 1 || arg === "--dry-run")) {
    await cmdRun(harnessFor(cmd), args.length === 2);
  } else {
    die(USAGE);
  }
}

try {
  await main();
} catch (error) {
  if (error instanceof Refused) {
    console.error(`refused: ${error.message}`);
    process.exit(EXIT.blocked); // tick refuses with 2, also for a pipeline that bin/job would refuse with 1
  }
  throw error;
}
process.exit(EXIT.ok);
