import {
  type WriteStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { LineRedactor, type Rules, loadRules, redact } from "../../bin/guard-lib/redact.ts";
import { pyDumps, readJson } from "../lib/json.ts";
import { obj } from "../lib/value.ts";
import { now } from "../lib/time.ts";
import { CONFIG, type Harness, POLICY_DIR, ROOT, SKILL, die } from "./env.ts";
import { auditSize, refusalsSince, tokensFrom } from "./runusage.ts";

export const RUNS = join(ROOT, ".planning", SKILL, "runs");
// Held-out jobs record here, outside the folder the proposer searches, so it never sees how they went.
export const HELDOUT_RUNS = join(ROOT, ".planning", SKILL, "runs-heldout");

// Every CLI has an entry; null means the CLI has no policy file of its own to snapshot.
const POLICY_FILE: Record<Harness, string | null> = {
  claude: "claude.json",
  opencode: "opencode.policy.jsonc",
  kiro: "kiro.json",
};

export type RunContext = { job: string; stage: string };

const KEEP_OUTPUT_BYTES = 4_000_000;
// Agent output can hold secrets that tools printed, so a run folder is readable by its owner only.
const PRIVATE_DIR = 0o700;
const PRIVATE_FILE = 0o600;

export type RunRecord = {
  dir: string;
  output: WriteStream;
  write: (chunk: Buffer, parse?: boolean) => void;
  finish: (exit: number) => void;
};

const safe = (text: string) => text.replace(/[^A-Za-z0-9._-]/g, "_");

export function heldOutJobs(): string[] {
  const list = existsSync(CONFIG) ? obj(readJson(CONFIG))["heldout_jobs"] : undefined;
  return Array.isArray(list) ? list.filter((job): job is string => typeof job === "string") : [];
}

export const runRoot = (job: string, heldOut: string[]): string =>
  heldOut.includes(job) ? HELDOUT_RUNS : RUNS;

export function runDirName(stamp: string, ctx: RunContext): string {
  return `${stamp.replace(/[-:]/g, "")}-${safe(ctx.job)}-${safe(ctx.stage)}`;
}

function snapshotHarness(dir: string, harness: Harness, rules: Rules): string[] {
  const target = join(dir, "harness");
  mkdirSync(target, { recursive: true, mode: PRIVATE_DIR });
  const sources = [
    POLICY_FILE[harness] && join(POLICY_DIR, "policy", POLICY_FILE[harness]),
    CONFIG,
  ];
  const copied: string[] = [];
  for (const source of sources) {
    if (source && existsSync(source)) {
      const text = redact(readFileSync(source, "utf8"), rules);
      writeFileSync(join(target, basename(source)), text, { mode: PRIVATE_FILE });
      copied.push(basename(source));
    }
  }
  return copied;
}

/**
 * Opens the folder for one stage-agent run: the exact argv and brief, the harness files in force, and
 * a file the caller streams the agent's output into. Raw output is kept on purpose, a summary loses the failures.
 */
export function startRun(
  harness: Harness,
  argv: string[],
  prompt: string,
  ctx: RunContext,
  rules: Rules = loadRules(CONFIG),
): RunRecord {
  // A bad pattern list stops the run: carrying on would write the output unredacted without anyone noticing.
  if (rules.error) {
    die(`${CONFIG}: redact: ${rules.error}`);
  }
  const started = now();
  const root = runRoot(ctx.job, heldOutJobs());
  const dir = join(root, runDirName(started, ctx));
  mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR });
  writeFileSync(join(dir, "prompt.txt"), redact(prompt, rules), { mode: PRIVATE_FILE });
  const snapshot = snapshotHarness(dir, harness, rules);
  const output = createWriteStream(join(dir, "output.log"), { mode: PRIVATE_FILE });
  const meta = {
    harness,
    job: ctx.job,
    stage: ctx.stage,
    started,
    argv: argv.map((arg) => redact(arg, rules)),
    snapshot,
  };
  writeFileSync(join(dir, "meta.json"), pyDumps(meta), { mode: PRIVATE_FILE });
  const auditStart = auditSize();
  const kept: Buffer[] = [];
  let keptBytes = 0;
  // One redactor per stream, so a half-written line on stdout is never joined to one from stderr.
  const redactors = { out: new LineRedactor(rules), err: new LineRedactor(rules) };
  return {
    dir,
    output,
    write(chunk, parse = true) {
      output.write((parse ? redactors.out : redactors.err).push(chunk));
      if (parse && keptBytes + chunk.length <= KEEP_OUTPUT_BYTES) {
        kept.push(chunk);
        keptBytes += chunk.length;
      }
    },
    finish(exit) {
      output.write(redactors.out.flush());
      output.write(redactors.err.flush());
      output.end();
      const ended = now();
      const tokens = tokensFrom(harness, Buffer.concat(kept).toString("utf8"));
      const refusals = refusalsSince(auditStart);
      const redacted = !rules.off;
      const result = { ...meta, ended, exit, passed: exit === 0, refusals, tokens, redacted };
      writeFileSync(join(dir, "result.json"), pyDumps(result), { mode: PRIVATE_FILE });
    },
  };
}
