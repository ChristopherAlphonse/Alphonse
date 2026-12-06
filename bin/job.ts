// The TypeScript `job`. `bin/job` hands every command to it when ALPHONSE_IMPL=ts.
import { runMain, die, need } from "../src/lib/errors.ts";
import { cmdBoard, cmdWatch } from "../src/job/board.ts";
import {
  cmdAct,
  cmdAdvance,
  cmdBrief,
  cmdClose,
  cmdCreate,
  cmdEdit,
  cmdNote,
  cmdProgress,
  cmdPrune,
  cmdQueue,
  cmdRetire,
  cmdRoute,
  cmdStack,
  cmdStanding,
  cmdWait,
} from "../src/job/commands.ts";
import { cmdGate } from "../src/job/gate.ts";
import { cmdHandoff } from "../src/job/handoff.ts";
import { cmdPipeline } from "../src/job/pipecmd.ts";
import { cmdCleanup, cmdProcs, cmdStopProc, cmdTimes } from "../src/job/procs.ts";

type Fn = (...args: string[]) => void;
// [function, arity]; null means the command checks its own arguments.
const COMMANDS: Record<string, [Fn, number | null]> = {
  create: [cmdCreate, null],
  advance: [cmdAdvance, 2],
  gate: [cmdGate, 1],
  stack: [cmdStack, 1],
  watch: [cmdWatch, 1],
  board: [cmdBoard, 0],
  route: [cmdRoute, 2],
  progress: [cmdProgress, 3],
  note: [cmdNote, 2],
  queue: [cmdQueue, 0],
  serve: [cmdWatch, 1],
  pipeline: [cmdPipeline, 0],
  standing: [cmdStanding, 0],
  times: [cmdTimes, 0],
  handoff: [cmdHandoff, 0],
  act: [cmdAct, 1],
  brief: [cmdBrief, 3],
  edit: [cmdEdit, 4],
  wait: [cmdWait, 1],
  close: [cmdClose, 1],
  prune: [cmdPrune, 0],
  cleanup: [cmdCleanup, 0],
  procs: [cmdProcs, 0],
  "stop-proc": [cmdStopProc, 1],
  retire: [cmdRetire, 1],
};
const HUMAN_ONLY = new Set(["approve", "commit", "unblock", "review-branch"]);
const DEFAULT_ARG: Record<string, string> = { serve: "8765", watch: "8766", wait: "90" };

runMain(() => {
  const [name = "", ...rest] = process.argv.slice(2);
  let args = rest;
  if (HUMAN_ONLY.has(name)) {
    die(`${name} is a human action: use the board`);
  }
  const entry = COMMANDS[name];
  if (!entry) {
    return die(`usage: job ${Object.keys(COMMANDS).join("|")}`);
  }
  const [fn, arity] = entry;
  if (name in DEFAULT_ARG && !args.length) {
    args = [DEFAULT_ARG[name] ?? ""];
  }
  if (name === "pipeline" || name === "standing") {
    // these take any arguments
  } else if (name === "create") {
    need(
      [2, 3, 4, 5, 7].includes(args.length),
      "create takes <id> <title> [--repo DIR] [--quick | --full | --review BASE HEAD | --investigate | --prove]",
    );
  } else {
    need(args.length === arity, `${name} takes ${arity} args`);
  }
  fn(...args);
});
