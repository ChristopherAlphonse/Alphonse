#!/usr/bin/env bun
import { USAGE } from "./cli/args.ts";
import { commands } from "./cli/commands.ts";
import { ensureBridge } from "./client/startup.ts";

const RUNS_WITHOUT_BRIDGE = new Set(["bridge", "stop"]);
const EXIT_USAGE = 2;
const EXIT_FAILURE = 1;
const FIRST_USER_ARG = 2;

const [name = "", ...args] = process.argv.slice(FIRST_USER_ARG);
const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
if (!command) {
  console.error(USAGE);
  process.exit(EXIT_USAGE);
}
try {
  if (!RUNS_WITHOUT_BRIDGE.has(name)) {
    await ensureBridge();
  }
  const output = await command(args);
  if (output !== undefined) {
    console.log(typeof output === "string" ? output : JSON.stringify(output));
  }
} catch (error) {
  const [firstLine] = (error instanceof Error ? error.message : String(error)).split("\n");
  console.error(`error: ${firstLine}`);
  process.exit(EXIT_FAILURE);
}
