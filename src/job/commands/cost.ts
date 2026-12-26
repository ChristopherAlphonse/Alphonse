import { need } from "../../lib/errors.ts";
import { settleRuns } from "../runs.ts";
import { type Spent, type Usage, savedUsage, shortCount, spentText, totalUsage } from "../usage.ts";

const NAME_WIDTH = 16;
const MODEL_WIDTH = 28;
const COUNT_WIDTH = 9;
const COST_WIDTH = 22;
const NO_VALUE = "-";

const cells = (values: string[]): string =>
  values
    .map((value, index) => value.padStart(index === values.length - 1 ? COST_WIDTH : COUNT_WIDTH))
    .join("");

const HEAD = cells(["runs", "input", "cached", "output", "cost"]);

const figures = (spent: Spent): string =>
  cells([
    String(spent.runs),
    shortCount(spent.input),
    shortCount(spent.cached),
    shortCount(spent.output),
    spentText(spent) || NO_VALUE,
  ]);

function grouped(rows: Usage[], keyOf: (row: Usage) => string): [string, Spent][] {
  const groups = new Map<string, Usage[]>();
  for (const row of rows) {
    const key = keyOf(row);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups].map(([key, members]) => [key, totalUsage(members)]);
}

const byStageAndModel = (row: Usage): string =>
  `${row.stage.padEnd(NAME_WIDTH)} ${(row.model || NO_VALUE).padEnd(MODEL_WIDTH)}`;

/** Prints what a job's runs used by stage and model, or one line per job when no id is given. */
export function cmdCost(...args: string[]): void {
  need(args.length <= 1, "usage: job cost [<id>]");
  const [id = ""] = args;
  settleRuns();
  const rows = savedUsage(id);
  if (!rows.length) {
    console.log(id ? `no finished runs recorded for ${id}` : "no finished runs recorded yet");
    return;
  }
  const lines = grouped(rows, id ? byStageAndModel : (row) => row.job);
  const width = Math.max(NAME_WIDTH, ...lines.map(([name]) => name.length));
  const title = id ? `${"stage".padEnd(NAME_WIDTH)} model` : "job";
  const total = totalUsage(rows);
  console.log(`${title.padEnd(width)}${HEAD}`);
  for (const [name, spent] of lines) {
    console.log(`${name.padEnd(width)}${figures(spent)}`);
  }
  console.log(`${"total".padEnd(width)}${figures(total)}`);
  if (total.unpriced) {
    console.log(
      `${total.unpriced} of ${total.runs} run(s) reported no cost, so the cost leaves them out.`,
    );
  }
}
