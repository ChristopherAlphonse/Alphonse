import { runMain, die, need } from "../src/lib/errors.ts";
import { cmdBoard, cmdWatch } from "../src/job/commands/board.ts";
import { cmdAct } from "../src/job/commands/approve.ts";
import { cmdPrune, cmdRetire } from "../src/job/commands/cleanup.ts";
import { cmdCost } from "../src/job/commands/cost.ts";
import { cmdCreate } from "../src/job/commands/create.ts";
import {
  cmdAdvance,
  cmdAuditCheck,
  cmdProgress,
  cmdRoute,
  cmdStack,
  cmdStatus,
} from "../src/job/commands/move.ts";
import { cmdBrief, cmdEdit, cmdNote, cmdStanding } from "../src/job/commands/notes.ts";
import { cmdQueue, cmdWait } from "../src/job/commands/queue.ts";
import { cmdClose, cmdOpenPrQueued } from "../src/job/commands/ship.ts";
import { cmdGate } from "../src/job/commands/gate.ts";
import { cmdRepeats } from "../src/job/commands/repeats.ts";
import { cmdHandoff } from "../src/job/commands/handoff.ts";
import { cmdPipeline } from "../src/job/pipeline/commands.ts";
import { cmdCleanup, cmdProcs, cmdStopProc, cmdTimes } from "../src/job/commands/procs.ts";

type Fn = (...args: string[]) => void;
// A command's arity is its declared parameter count (fn.length); rest parameters are not counted.
const COMMANDS: Record<string, Fn> = {
  create: cmdCreate,
  advance: cmdAdvance,
  gate: cmdGate,
  stack: cmdStack,
  watch: cmdWatch,
  board: cmdBoard,
  route: cmdRoute,
  progress: cmdProgress,
  status: cmdStatus,
  "audit-check": cmdAuditCheck,
  note: cmdNote,
  queue: cmdQueue,
  serve: cmdWatch,
  pipeline: cmdPipeline,
  standing: cmdStanding,
  times: cmdTimes,
  cost: cmdCost,
  handoff: cmdHandoff,
  act: cmdAct,
  brief: cmdBrief,
  edit: cmdEdit,
  wait: cmdWait,
  close: cmdClose,
  openpr: cmdOpenPrQueued,
  prune: cmdPrune,
  cleanup: cmdCleanup,
  procs: cmdProcs,
  "stop-proc": cmdStopProc,
  retire: cmdRetire,
  repeats: cmdRepeats,
};
// These take a rest parameter and check the extra arguments themselves.
const VARIADIC = new Set(["create", "pipeline", "standing", "status", "repeats", "cost"]);
const HUMAN_ONLY = new Set([
  "approve",
  "commit",
  "unblock",
  "retry",
  "restore-audit",
  "review-branch",
  "post-comments",
]);
const FIRST_USER_ARG = 2;
const DEFAULT_ARG: Record<string, string> = { serve: "8765", watch: "8766", wait: "90" };

runMain(() => {
  const [name = "", ...rest] = process.argv.slice(FIRST_USER_ARG);
  let args = rest;
  if (HUMAN_ONLY.has(name)) {
    die(`${name} is a human action: use the board`);
  }
  const fn = COMMANDS[name];
  if (!fn) {
    die(`usage: job ${Object.keys(COMMANDS).join("|")}`);
  }
  if (name in DEFAULT_ARG && !args.length) {
    args = [DEFAULT_ARG[name] ?? ""];
  }
  if (VARIADIC.has(name)) {
    need(args.length >= fn.length, `${name} takes at least ${fn.length} args`);
  } else {
    need(args.length === fn.length, `${name} takes ${fn.length} args`);
  }
  fn(...args);
});
