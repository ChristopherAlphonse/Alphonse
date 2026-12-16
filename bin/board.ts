import { EXIT, Refused } from "../src/lib/errors.ts";
import { cmdEnsure, cmdStop, cmdWatch, FIRST_PORT } from "../src/board/process/lifecycle.ts";

const FIRST_USER_ARG = 2;
const [cmd, arg] = process.argv.slice(FIRST_USER_ARG);
try {
  if (cmd === "watch") {
    await cmdWatch(arg ?? String(FIRST_PORT)); // the server keeps the process alive
  } else if (cmd === "ensure") {
    await cmdEnsure();
    process.exit(EXIT.ok);
  } else if (cmd === "stop") {
    await cmdStop();
    process.exit(EXIT.ok);
  } else {
    throw new Refused("usage: board watch [port|auto] | board ensure | board stop");
  }
} catch (error) {
  if (error instanceof Refused) {
    console.error(`refused: ${error.message}`);
    process.exit(EXIT.fail);
  }
  throw error;
}
