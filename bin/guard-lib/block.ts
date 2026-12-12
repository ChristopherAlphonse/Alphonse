import { writeSync } from "node:fs";
// no src/ imports: the installed guard runs as a standalone file
const STDERR_FD = 2;
const EXIT_BLOCKED = 2;

export function block(why: string): never {
  writeSync(
    STDERR_FD,
    `blocked by the alphonse policy: ${why}. Run it yourself in a terminal if you mean it.\n`,
  );
  process.exit(EXIT_BLOCKED);
}
