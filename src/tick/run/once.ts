import { EXIT } from "../../lib/errors.ts";
import { formatJson } from "../../lib/json.ts";
import { type Harness, SKILL } from "../core/env.ts";
import { assertPolicyReady } from "../install/policy.ts";
import { customStageCommand, stageArgv } from "./argv.ts";
import { driveRows } from "./drive.ts";
import { Interrupted } from "./timing.ts";

export async function cmdRun(harness: Harness, dry: boolean): Promise<void> {
  assertPolicyReady(harness);
  if (dry) {
    const argv = stageArgv(customStageCommand(), harness, "<brief>", { agent: `${SKILL}-<stage>` });
    process.stdout.write(`${formatJson(argv)}\n`);
    return;
  }
  const ctl = new AbortController();
  process.once("SIGINT", () => ctl.abort());
  try {
    const stalls = new Map<string, number>();
    const announce = (line: string) => console.log(line);
    const { status } = await driveRows(harness, stalls, ctl.signal, announce);
    console.log(status);
  } catch (error) {
    if (error instanceof Interrupted) {
      process.exit(EXIT.interrupted);
    }
    throw error;
  }
}
