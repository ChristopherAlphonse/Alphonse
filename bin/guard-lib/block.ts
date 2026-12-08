import { writeSync } from "node:fs";

export function block(why: string): never {
  writeSync(
    2,
    `blocked by the alphonse policy: ${why}. Run it yourself in a terminal if you mean it.\n`,
  );
  process.exit(2);
}
