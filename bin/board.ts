// The TypeScript `board`. `bin/board` hands every command to it when ALPHONSE_IMPL=ts.
import { Refused } from "../src/lib/errors.ts";
import { cmdEnsure, cmdStop, cmdWatch } from "../src/board/lifecycle.ts";

const [cmd, arg] = process.argv.slice(2);
try {
  if (cmd === "watch") {
    await cmdWatch(arg ?? "8766"); // the server keeps the process alive
  } else if (cmd === "ensure") {
    await cmdEnsure();
    process.exit(0);
  } else if (cmd === "stop") {
    await cmdStop();
    process.exit(0);
  } else {
    throw new Refused("usage: board watch [port|auto] | board ensure | board stop");
  }
} catch (e) {
  if (e instanceof Refused) {
    console.error(`refused: ${e.message}`);
    process.exit(1);
  }
  throw e;
}
