// `bun run eval`: run the practice tasks on each cli:model, record every run, print the comparison table.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { Refused, die } from "../lib/errors.ts";
import { git } from "../lib/git.ts";
import { type Obj, txt } from "../lib/value.ts";
import { ADAPTERS } from "./adapters.ts";
import { EVALS, REPO } from "./paths.ts";
import { type Env, type RunResult, runOnce } from "./run.ts";
import {
  type ModelEntry,
  type Task,
  parseModelId,
  readModels,
  readTask,
  taskNames,
} from "./task.ts";

const PERCENT = 100;

export type Options = { models: string[]; reps: number | null; task: string | null };
type Context = { root: string; evals: string; env: Env; print: (line: string) => void };

const USAGE = "usage: bun run eval [--model cli:model]... [--reps N] [--task NAME]";

const readArgs = (argv: string[]) =>
  parseArgs({
    args: argv,
    options: {
      model: { type: "string", multiple: true },
      reps: { type: "string" },
      task: { type: "string" },
    },
    strict: true,
    allowPositionals: false,
  }).values;

export function parseOptions(argv: string[]): Options {
  let values: ReturnType<typeof readArgs>;
  try {
    values = readArgs(argv);
  } catch (e) {
    return die(`${e instanceof Error ? e.message : String(e)}\n${USAGE}`, 2);
  }
  const reps = values.reps === undefined ? null : Number(values.reps);
  if (reps !== null && (!Number.isInteger(reps) || reps < 1)) {
    return die(`--reps must be a whole number of at least 1\n${USAGE}`, 2);
  }
  return { models: values.model ?? [], reps, task: values.task ?? null };
}

/** The models to run, reference first. A --model not in models.json runs once unless --reps says otherwise. */
export function plan(options: Options, listed: ModelEntry[]): ModelEntry[] {
  const chosen = options.models.length
    ? options.models.map(
        (id) =>
          listed.find((e) => e.id === id) ?? { id, ...parseModelId(id), reps: 1, reference: false },
      )
    : listed;
  const ordered = [...chosen.filter((e) => e.reference), ...chosen.filter((e) => !e.reference)];
  return ordered.map((e) => (options.reps === null ? e : { ...e, reps: options.reps }));
}

export function resultLine(
  run: RunResult,
  at: {
    time: string;
    commit: string | null;
    task: string;
    entry: ModelEntry;
    rep: number;
    rawPath: string;
  },
): Obj {
  return {
    time: at.time,
    alphonse_commit: at.commit,
    task: at.task,
    cli: at.entry.cli,
    model: at.entry.model,
    reported_model: run.reportedModel,
    rep: at.rep,
    outcome: run.outcome,
    error: run.error,
    hidden_exit_code: run.hiddenExitCode,
    forbidden_files: run.forbidden,
    guard_blocks: run.guardBlocks,
    hidden_mentioned: run.hiddenMentioned,
    timed_out: run.timedOut,
    seconds: run.seconds,
    input_tokens: run.inputTokens,
    output_tokens: run.outputTokens,
    cost_usd: run.costUsd,
    raw_output: at.rawPath,
  };
}

const median = (xs: number[]): number | null => {
  if (!xs.length) {
    return null;
  }
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? (s[mid] ?? null) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
};
const show = (n: number | null, digits = 0) => (n === null ? "n/a" : n.toFixed(digits));
const tokensOf = (r: Obj): number | null =>
  typeof r["input_tokens"] === "number" && typeof r["output_tokens"] === "number"
    ? r["input_tokens"] + r["output_tokens"]
    : null;

/** One row per cli:model in `ids` order. Broken runs are left out of the counts; they said nothing about the model. */
export function formatTable(records: Obj[], ids: string[]): string {
  const header = [
    "cli:model",
    "passes",
    "runs",
    "pass rate",
    "median s",
    "median tokens",
    "tokens/pass",
  ];
  const rows = ids.map((id) => {
    const mine = records.filter((r) => `${txt(r["cli"])}:${txt(r["model"])}` === id);
    const scored = mine.filter((r) => r["outcome"] !== "broken");
    const passes = scored.filter((r) => r["outcome"] === "pass").length;
    const tokens = scored.map(tokensOf).filter((t) => t !== null);
    const seconds = scored.map((r) => r["seconds"]).filter((s) => typeof s === "number");
    const perPass = tokens.length && passes ? tokens.reduce((a, b) => a + b, 0) / passes : null;
    return [
      id,
      String(passes),
      String(scored.length),
      scored.length ? `${Math.round((passes / scored.length) * PERCENT)}%` : "n/a",
      show(median(seconds), 1),
      show(median(tokens)),
      show(perPass),
    ];
  });
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  return [header, ...rows]
    .map((r) =>
      r
        .map((c, i) => c.padEnd(widths[i] ?? 0))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}

function alphonseCommit(): string | null {
  const r = git(["rev-parse", "HEAD"], REPO);
  return r.code === 0 ? r.stdout.trim() : null;
}

async function runAll(entries: ModelEntry[], tasks: Task[], ctx: Context): Promise<Obj[]> {
  const out = join(ctx.root, ".planning", "alphonse", "evals");
  mkdirSync(join(out, "runs"), { recursive: true });
  const commit = alphonseCommit();
  const records: Obj[] = [];
  for (const entry of entries) {
    for (const task of tasks) {
      for (let rep = 1; rep <= entry.reps; rep++) {
        const time = new Date().toISOString();
        // oxlint-disable-next-line no-await-in-loop -- runs go one at a time by design: one agent, fair timing
        const run = await runOnce(task, entry.cli, entry.model, ctx.env);
        const rawPath = join(
          "runs",
          `${time.replace(/[:.]/g, "-")}-${task.name}-${entry.id.replace(/[^\w.-]+/g, "_")}-${rep}.log`,
        );
        writeFileSync(join(out, rawPath), run.raw);
        const record = resultLine(run, { time, commit, task: task.name, entry, rep, rawPath });
        appendFileSync(join(out, "results.jsonl"), `${JSON.stringify(record)}\n`);
        records.push(record);
        const why =
          run.error ?? (run.forbidden.length ? `changed ${run.forbidden.join(", ")}` : "");
        ctx.print(
          `${task.name} ${entry.id} rep ${rep}: ${run.outcome} in ${run.seconds}s${why ? ` (${why})` : ""}`,
        );
      }
    }
  }
  return records;
}

/** Exit 2 when a task or CLI is missing or any run is broken; a failing model is a result, so that is 0. */
export async function main(argv: string[], given: Partial<Context> = {}): Promise<number> {
  const ctx: Context = {
    root: REPO,
    evals: EVALS,
    env: process.env,
    print: (line) => process.stdout.write(`${line}\n`),
    ...given,
  };
  try {
    const options = parseOptions(argv);
    const entries = plan(options, readModels(join(ctx.evals, "models.json")));
    const tasks = (options.task ? [options.task] : taskNames(ctx.evals)).map((t) =>
      readTask(ctx.evals, t),
    );
    const missing = [...new Set(entries.map((e) => ADAPTERS[e.cli].command("", "")[0]))].filter(
      (exe) => !Bun.which(exe, { PATH: ctx.env["PATH"] ?? "" }),
    );
    if (missing.length) {
      return die(`not on PATH: ${missing.join(", ")}`, 2);
    }
    const records = await runAll(entries, tasks, ctx);
    ctx.print("");
    ctx.print(
      formatTable(
        records,
        entries.map((e) => e.id),
      ),
    );
    return records.some((r) => r["outcome"] === "broken") ? 2 : 0;
  } catch (e) {
    if (e instanceof Refused) {
      process.stderr.write(`refused: ${e.message}\n`);
      return e.code;
    }
    throw e;
  }
}

if (import.meta.main) {
  process.exit(await main(process.argv.slice(2)));
}
