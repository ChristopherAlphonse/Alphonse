import { EXIT, Refused } from "../src/lib/errors.ts";
import { BLOCKED } from "../src/tick/policy.ts";
import { die, isHarness } from "../src/tick/env.ts";
import { cmdLoop, cmdRun, cmdStop } from "../src/tick/run.ts";
import { cmdStats } from "../src/tick/runstats.ts";
import {
  cmdAlias,
  cmdCheck,
  cmdInstall,
  cmdPrint,
  cmdSetup,
  harnessFor,
} from "../src/tick/install.ts";

const args = process.argv.slice(2);
const [cmd, arg] = args;
const DEFAULT_LOOP_SECONDS = 15;

const USAGE =
  "usage: tick <harness> [--dry-run] | setup [harness] | alias | stop | check|install|print [harness] | loop [harness] [seconds] [--once] | list | stats [--heldout]";

async function main(): Promise<void> {
  if (
    args.length >= 1 &&
    args.length <= 2 &&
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
  } else if (cmd === "setup" && args.length <= 2) {
    cmdSetup(arg);
  } else if (cmd === "loop") {
    const rest = args.slice(1);
    const given =
      rest[0] !== undefined && !/^\d+$/.test(rest[0]) && rest[0] !== "--once"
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
    await cmdLoop(
      harnessFor(given),
      nums[0] ? Number(nums[0]) : DEFAULT_LOOP_SECONDS,
      rest.includes("--once"),
    );
  } else if (cmd === "stats" && (args.length === 1 || arg === "--heldout")) {
    cmdStats(args.length === 2);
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
