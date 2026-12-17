import { existsSync } from "node:fs";
import { join } from "node:path";
import { checkCommands } from "../../lib/config.ts";
import { need } from "../../lib/errors.ts";
import { type Repeat, findRepeats, fixJobId } from "../logic/repeats.ts";
import { ARCHIVE, auditLines, config, jobdir } from "../state.ts";
import { cmdCreate } from "./create.ts";
import { cmdBrief } from "./notes.ts";

const OPEN_FLAG = "--open";
const JOBS_SHOWN = 5;

const fixBrief = (repeat: Repeat): string =>
  `The same failure happened ${repeat.count} times (jobs: ${repeat.jobs.slice(0, JOBS_SHOWN).join(", ")}): "${repeat.signature}". ` +
  "Fix the system that let it repeat, not one job: a standing rule, a stage hint, a skill, a test, or harness code. " +
  "Read the audit log and those jobs' lessons.md first, name the root cause in the spec, and say how the fix stops a third occurrence.";

function openFixJob(repeat: Repeat): void {
  const jid = fixJobId(repeat.signature);
  const isKnown = existsSync(jobdir(jid)) || existsSync(join(ARCHIVE, jid));
  if (isKnown) {
    return;
  }
  cmdCreate(jid, `Stop a repeated failure: ${repeat.signature}`);
  cmdBrief(jid, "spec", fixBrief(repeat));
}

export function cmdRepeats(...args: string[]): void {
  need(
    args.every((arg) => arg === OPEN_FLAG),
    `usage: repeats [${OPEN_FLAG}]`,
  );
  const cfg = config();
  const checkNames = Object.keys(cfg.checks ? checkCommands(cfg) : {});
  const repeats = findRepeats(auditLines(), checkNames);
  for (const repeat of repeats) {
    const jid = fixJobId(repeat.signature);
    console.log(`${repeat.count}x\t${jid}\t${repeat.signature}\t${repeat.jobs.join(",")}`);
  }
  if (!args.includes(OPEN_FLAG)) {
    return;
  }
  for (const repeat of repeats) {
    openFixJob(repeat);
  }
}
