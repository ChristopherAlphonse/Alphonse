import { type Spent, isUnpriced, spentText } from "./spent.ts";

const HALF = 0.5;

/** One sample's result: every check that failed, in plain words. */
export type Graded = { pass: boolean; failures: string[] };

export type Row = {
  case: string;
  sample: number;
  cli: string;
  exit: number;
  verdict: Graded;
  body: string | null;
  spent: Spent;
};

/** What a comparison reads from an earlier run's row. A file saved before rows had `spent` fits. */
export type BaselineRow = Pick<Row, "case" | "verdict">;

/** A case fails when half or more of its samples fail: one lucky sample does not pass it. */
export const caseFails = (verdicts: Graded[]): boolean =>
  verdicts.length === 0 ||
  verdicts.filter((verdict) => !verdict.pass).length >= verdicts.length * HALF;

const verdictsOf = (rows: BaselineRow[], id: string): Graded[] =>
  rows.filter((row) => row.case === id).map((row) => row.verdict);

function resultOf(verdicts: Graded[]): string {
  if (!verdicts.length) {
    return "none";
  }
  return caseFails(verdicts) ? "fail" : "pass";
}

function caseSpent(rows: Row[]): string {
  const unpriced = rows.filter((row) => isUnpriced(row.spent)).length;
  return [spentText(rows.map((row) => row.spent)), unpriced ? `${unpriced} unpriced` : ""]
    .filter(Boolean)
    .join(", ");
}

function totalSpent(rows: Row[]): string {
  const total = spentText(rows.map((row) => row.spent)) || "unknown";
  const unpriced = rows.filter((row) => isUnpriced(row.spent));
  const spent = `Spent: ${total} on ${rows.length} sample(s)`;
  if (!unpriced.length) {
    return `${spent}.`;
  }
  const names = unpriced.map((row) => `${row.case} #${row.sample}`).join(", ");
  return `${spent}, leaving out every pass that reported no cost. ${unpriced.length} unpriced: ${names}.`;
}

/**
 * The `summary.md` table of a run, beside its baseline's results, then what the run spent and each
 * failed sample.
 */
export function summarize(run: {
  name: string;
  cli: string;
  samples: number;
  cases: { id: string; control?: boolean }[];
  rows: Row[];
  baseline: BaselineRow[] | null;
}): string {
  return [
    `# ${run.name} on ${run.cli}, ${run.samples} sample(s) per case`,
    "",
    "| Case | Passed samples | Result | Baseline | Spent |",
    "| ---- | -------------- | ------ | -------- | ----- |",
    ...run.cases.map(({ id, control }) => {
      const verdicts = verdictsOf(run.rows, id);
      const spent = caseSpent(run.rows.filter((row) => row.case === id));
      const passed = verdicts.filter((verdict) => verdict.pass).length;
      const label = control ? `${id} (control)` : id;
      const before = resultOf(verdictsOf(run.baseline ?? [], id));
      return `| ${label} | ${passed}/${verdicts.length} | ${resultOf(verdicts)} | ${before} | ${spent} |`;
    }),
    "",
    totalSpent(run.rows),
    "",
    ...run.rows
      .filter((row) => !row.verdict.pass)
      .map(
        (row) =>
          `- ${row.case} #${row.sample} (exit ${row.exit}): ${row.verdict.failures.join("; ")}`,
      ),
    "",
  ].join("\n");
}
