import { existsSync } from "node:fs";
import { EXIT } from "../lib/errors.ts";
import type { RunSummary } from "./runs.ts";
import { DB_PATH, db } from "./sessions.ts";

const THOUSAND = 1000;
const MILLION = 1_000_000;
const MONEY_DIGITS = 2;
/** The exit code a pass is closed with when it was stopped at its time limit. */
export const EXIT_TIMED_OUT = 124;

/**
 * How a run ended: exit 0, any other exit, stopped at its time limit, or stopped before its CLI
 * finished.
 */
export type Outcome = "done" | "failed" | "timed-out" | "interrupted";

/**
 * What one finished run used, as one row of the `usage` table.
 *
 * A row whose `harness` is null is an old one, saved before that column existed: its `input` already
 * includes cache writes, and every field from `harness` down is null. `input + (cache_write ?? 0)`
 * means the same on both kinds.
 */
export type Usage = {
  run: string;
  /** Empty for a run that belongs to no job, such as a probe or a project chat. */
  job: string;
  stage: string;
  model: string;
  /** Input tokens, subagents included. Like `cached` and `output`, 0 when the CLI reported none. */
  input: number;
  cached: number;
  output: number;
  /** Kiro's credits, or null from a CLI that reports none. */
  credits: number | null;
  /** The CLI's own figure in US dollars, or null when the run reported none. */
  cost: number | null;
  /** The CLI. Null only on an old row. */
  harness: string | null;
  /** What started the run: `stage`, `probe`, `chat` or `post`. */
  source: string | null;
  /** Null on a row with a `harness` means the CLI reported no token counts at all. */
  cache_write: number | null;
  /** Requests the main agent made. Subagent requests are not counted. */
  requests: number | null;
  /** The main agent's first request: input, cache reads and cache writes together. */
  first_context: number | null;
  /** The main agent's largest request, counted the same way. */
  peak_context: number | null;
  /** The main agent's compactions, or null when the CLI does not stream them. */
  compactions: number | null;
  /** Null when the stream showed none, because a CLI can compact a subagent without saying so. */
  sub_compactions: number | null;
  /** The part of `cost` that subagents spent, or null when the CLI does not separate it. */
  sub_cost: number | null;
  /** From the run's start to its end, to the second. Null when nothing recorded the end. */
  duration_ms: number | null;
  exit: number | null;
  outcome: Outcome | null;
};

export type Spent = Pick<Usage, "cached" | "output" | "credits" | "cost"> & {
  runs: number;
  /** Input tokens with cache writes included, because an old row cannot separate them. */
  input: number;
  /** Runs that reported neither a cost nor credits, so the total leaves them out. */
  unpriced: number;
};

/** The outcome of a run that is over. `exit` is null when nothing recorded an exit code. */
export function outcomeOf(exit: number | null): Outcome {
  if (exit === null) {
    return "interrupted";
  }
  if (exit === EXIT_TIMED_OUT) {
    return "timed-out";
  }
  return exit === EXIT.ok ? "done" : "failed";
}

function durationOf({ start, end }: RunSummary): number | null {
  const duration = Date.parse(end) - Date.parse(start);
  return Number.isNaN(duration) ? null : duration;
}

/** The row to save for a run that is over. */
export function usageOf(run: RunSummary): Usage {
  const { input = 0, cacheRead = 0, output = 0 } = run.tokens ?? {};
  const isCut = run.outcome === "interrupted";
  return {
    run: run.id,
    job: run.job ?? "",
    stage: run.stage || run.source,
    model: run.model,
    input,
    cached: cacheRead,
    output,
    credits: run.credits,
    // A run that was cut off has no final cost, and a part of one would read as the whole.
    cost: isCut ? null : run.cost,
    harness: run.harness,
    source: run.source,
    cache_write: run.tokens?.cacheWrite ?? null,
    requests: run.requests,
    first_context: run.firstContext,
    peak_context: run.peakContext,
    compactions: run.compactions,
    sub_compactions: run.subCompactions,
    sub_cost: isCut ? null : run.subCost,
    duration_ms: durationOf(run),
    exit: run.exit,
    outcome: run.outcome,
  };
}

/** Saves a run's usage. It outlives the run's own log, which is deleted after a while. */
export function saveUsage(usage: Usage): void {
  db()
    .query(
      `INSERT OR REPLACE INTO usage
         (run, job, stage, model, input, cached, output, credits, cost, harness, source, cache_write,
          requests, first_context, peak_context, compactions, sub_compactions, sub_cost,
          duration_ms, exit, outcome)
       VALUES
         ($run, $job, $stage, $model, $input, $cached, $output, $credits, $cost, $harness, $source,
          $cache_write, $requests, $first_context, $peak_context, $compactions, $sub_compactions,
          $sub_cost, $duration_ms, $exit, $outcome)`,
    )
    .run(usage);
}

/**
 * Every saved run of a job, oldest first, or of one job when `job` is given. Runs that belong to no
 * job are left out.
 */
export function savedUsage(job = ""): Usage[] {
  if (!existsSync(DB_PATH)) {
    return [];
  }
  return db()
    .query<Usage, { job: string }>(
      "SELECT * FROM usage WHERE job <> '' AND $job IN ('', job) ORDER BY run",
    )
    .all({ job });
}

/**
 * The runs whose saved row is final. An interrupted one is not: its agent can outlive the loop and
 * write more, or its log was read just before its end line was written.
 */
export function settledRunIds(): Set<string> {
  if (!existsSync(DB_PATH)) {
    return new Set();
  }
  const rows = db()
    .query<{ run: string }, []>("SELECT run FROM usage WHERE outcome IS NOT 'interrupted'")
    .all();
  return new Set(rows.map((row) => row.run));
}

const addKnown = (total: number | null, value: number | null): number | null =>
  value === null ? total : (total ?? 0) + value;

export function totalUsage(rows: Usage[]): Spent {
  return rows.reduce<Spent>(
    (total, row) => ({
      runs: total.runs + 1,
      input: total.input + row.input + (row.cache_write ?? 0),
      cached: total.cached + row.cached,
      output: total.output + row.output,
      credits: addKnown(total.credits, row.credits),
      cost: addKnown(total.cost, row.cost),
      unpriced: total.unpriced + (row.cost === null && row.credits === null ? 1 : 0),
    }),
    { runs: 0, input: 0, cached: 0, output: 0, credits: null, cost: null, unpriced: 0 },
  );
}

export function shortCount(value: number): string {
  if (value >= MILLION) {
    return `${(value / MILLION).toFixed(1)}M`;
  }
  return value >= THOUSAND ? `${Math.round(value / THOUSAND)}k` : String(value);
}

/**
 * A total in the unit its CLI reports: dollars, credits, or both. Falls back to a token count when
 * no run cost anything, and to an empty string when nothing was reported.
 */
export function spentText({ cost, credits, input, cached, output }: Spent): string {
  const priced = [
    cost ? `$${cost.toFixed(MONEY_DIGITS)}` : "",
    credits ? `${credits.toFixed(MONEY_DIGITS)} credits` : "",
  ].filter(Boolean);
  if (priced.length) {
    return priced.join(" + ");
  }
  const tokens = input + cached + output;
  return tokens ? `${shortCount(tokens)} tokens` : "";
}
