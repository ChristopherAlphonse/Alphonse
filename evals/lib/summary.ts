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
};

/** A case fails when half or more of its samples fail: one lucky sample does not pass it. */
export const caseFails = (verdicts: Graded[]): boolean =>
  verdicts.length === 0 ||
  verdicts.filter((verdict) => !verdict.pass).length >= verdicts.length * HALF;

const verdictsOf = (rows: Row[], id: string): Graded[] =>
  rows.filter((row) => row.case === id).map((row) => row.verdict);

function resultOf(verdicts: Graded[]): string {
  if (!verdicts.length) {
    return "none";
  }
  return caseFails(verdicts) ? "fail" : "pass";
}

/** The `summary.md` table of a run, beside its baseline's results, then each failed sample. */
export function summarize(run: {
  name: string;
  cli: string;
  samples: number;
  cases: { id: string; control?: boolean }[];
  rows: Row[];
  baseline: Row[] | null;
}): string {
  return [
    `# ${run.name} on ${run.cli}, ${run.samples} sample(s) per case`,
    "",
    "| Case | Passed samples | Result | Baseline |",
    "| ---- | -------------- | ------ | -------- |",
    ...run.cases.map(({ id, control }) => {
      const verdicts = verdictsOf(run.rows, id);
      const passed = verdicts.filter((verdict) => verdict.pass).length;
      const label = control ? `${id} (control)` : id;
      const before = resultOf(verdictsOf(run.baseline ?? [], id));
      return `| ${label} | ${passed}/${verdicts.length} | ${resultOf(verdicts)} | ${before} |`;
    }),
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
