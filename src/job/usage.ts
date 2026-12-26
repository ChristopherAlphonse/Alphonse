import { existsSync } from "node:fs";
import { DB_PATH, db } from "./sessions.ts";

const THOUSAND = 1000;
const MILLION = 1_000_000;
const MONEY_DIGITS = 2;

/** What one finished run used. Token counts are 0 when the CLI reports none. */
export type Usage = {
  run: string;
  job: string;
  stage: string;
  model: string;
  input: number;
  cached: number;
  output: number;
  /** Kiro's credits, or null from a CLI that reports none. */
  credits: number | null;
  /** The CLI's own figure in US dollars, or null when the run reported none. */
  cost: number | null;
};

export type Spent = Omit<Usage, "run" | "job" | "stage" | "model"> & {
  runs: number;
  /** Runs that reported neither a cost nor credits, so the total leaves them out. */
  unpriced: number;
};

/** Saves a run's usage. It outlives the run's own log, which is deleted after a while. */
export function saveUsage(usage: Usage): void {
  db()
    .query(
      `INSERT OR REPLACE INTO usage (run, job, stage, model, input, cached, output, credits, cost)
       VALUES ($run, $job, $stage, $model, $input, $cached, $output, $credits, $cost)`,
    )
    .run(usage);
}

/** Every saved run, oldest first, for one job when `job` is given. */
export function savedUsage(job = ""): Usage[] {
  if (!existsSync(DB_PATH)) {
    return [];
  }
  return db()
    .query<Usage, { job: string }>("SELECT * FROM usage WHERE $job IN ('', job) ORDER BY run")
    .all({ job });
}

const addKnown = (total: number | null, value: number | null): number | null =>
  value === null ? total : (total ?? 0) + value;

export function totalUsage(rows: Usage[]): Spent {
  return rows.reduce<Spent>(
    (total, row) => ({
      runs: total.runs + 1,
      input: total.input + row.input,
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
