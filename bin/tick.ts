import { EXIT, Refused } from "../src/lib/errors.ts";
import { BLOCKED } from "../src/tick/core/policy.ts";
import { type Harness, die, isHarness } from "../src/tick/core/env.ts";
import { harnessFor } from "../src/tick/install/harness.ts";
import { cmdCheck, cmdInstall, cmdPrint } from "../src/tick/install/policy.ts";
import { cmdSandbox } from "../src/tick/install/sandbox.ts";
import { cmdSetup } from "../src/tick/install/setup.ts";
import { cmdDoctor } from "../src/tick/install/doctor.ts";
import { cmdAlias } from "../src/tick/install/shell-setup.ts";
import { cmdLoop } from "../src/tick/run/loop.ts";
import { cmdRun } from "../src/tick/run/once.ts";
import { cmdStop } from "../src/tick/run/stop.ts";

const FIRST_USER_ARG = 2;
const args = process.argv.slice(FIRST_USER_ARG);
const MAX_TICK_ARGS = 2;
const ONLY_COMMAND = 1;
const [cmd, arg] = args;
const COMMAND_AND_DRY_RUN = 2;
const MAX_LOOP_SECONDS_ARGS = 1;
const MAX_ONCE_FLAGS = 1;
const DEFAULT_LOOP_SECONDS = 15;

const USAGE =
  "usage: tick <harness> [--dry-run] | setup [harness] | alias | stop | check|install|print|doctor|sandbox [harness] | loop [harness] [seconds] [--once] | list";

const POLICY_COMMANDS: Record<string, (harness: Harness) => void> = {
  install: cmdInstall,
  check: cmdCheck,
  print: cmdPrint,
  doctor: (harness) => cmdDoctor(harness),
  sandbox: (harness) => cmdSandbox(harness),
};

async function main(): Promise<void> {
  const policyCommand =
    cmd !== undefined && Object.hasOwn(POLICY_COMMANDS, cmd) ? POLICY_COMMANDS[cmd] : undefined;
  if (policyCommand && args.length <= MAX_TICK_ARGS) {
    policyCommand(harnessFor(arg));
  } else if (cmd === "alias" && args.length === ONLY_COMMAND) {
    cmdAlias();
  } else if (cmd === "stop" && args.length === ONLY_COMMAND) {
    await cmdStop();
  } else if (cmd === "setup" && args.length <= MAX_TICK_ARGS) {
    cmdSetup(arg);
  } else if (cmd === "loop") {
    const [, ...rest] = args;
    const [firstWord] = rest;
    const isHarnessWord =
      firstWord !== undefined && !/^\d+$/.test(firstWord) && firstWord !== "--once";
    const given = isHarnessWord ? rest.shift() : undefined;
    const nums = rest.filter((word) => word !== "--once");
    const isBadLoopArgs =
      nums.length > MAX_LOOP_SECONDS_ARGS ||
      rest.filter((word) => word === "--once").length > MAX_ONCE_FLAGS ||
      !nums.every((num) => /^\d+$/.test(num) && Number(num) > 0);
    if (isBadLoopArgs) {
      die("usage: tick loop [harness] [seconds] [--once]");
    }
    const [seconds] = nums;
    await cmdLoop(
      harnessFor(given),
      seconds ? Number(seconds) : DEFAULT_LOOP_SECONDS,
      rest.includes("--once"),
    );
  } else if (cmd === "list" && args.length === ONLY_COMMAND) {
    console.log(BLOCKED.map((entry) => entry.join(" ")).join("\n"));
  } else if (isHarness(cmd) && (args.length === ONLY_COMMAND || arg === "--dry-run")) {
    await cmdRun(harnessFor(cmd), args.length === COMMAND_AND_DRY_RUN);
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
