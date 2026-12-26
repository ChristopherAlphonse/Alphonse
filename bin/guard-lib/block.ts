import { writeSync } from "node:fs";
// no src/ imports: the installed guard runs as a standalone file
const STDERR_FD = 2;
const EXIT_BLOCKED = 2;
const NEXT_STEP =
  "Take the alternative named here if there is one; do not hunt for another way around it. If the work cannot go on without it, stop and report BLOCKED with this exact command, or ask the user to run it.";

/** Refuses the tool call: tells the agent why on stderr, then what to do next, and exits 2. */
export function block(why: string): never {
  writeSync(STDERR_FD, `blocked by the alphonse policy: ${why.replace(/\.$/, "")}. ${NEXT_STEP}\n`);
  process.exit(EXIT_BLOCKED);
}
