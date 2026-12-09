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
  note: cmdNote,
  queue: cmdQueue,
  serve: cmdWatch,
  pipeline: cmdPipeline,
  standing: cmdStanding,
  times: cmdTimes,
  handoff: cmdHandoff,
  act: cmdAct,
  brief: cmdBrief,
  edit: cmdEdit,
  wait: cmdWait,
  close: cmdClose,
  prune: cmdPrune,
  cleanup: cmdCleanup,
  procs: cmdProcs,
  "stop-proc": cmdStopProc,
  retire: cmdRetire,
};
// These take a rest parameter and check the extra arguments themselves.
const VARIADIC = new Set(["create", "pipeline", "standing"]);
const HUMAN_ONLY = new Set(["approve", "commit", "unblock", "review-branch", "post-comments"]);
const DEFAULT_ARG: Record<string, string> = { serve: "8765", watch: "8766", wait: "90" };

runMain(() => {
  const [name = "", ...rest] = process.argv.slice(2);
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
