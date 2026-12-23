import { readFileSync } from "node:fs";
import { SHIP_CASES } from "./cases.ts";
import { caseFails } from "../lib/summary.ts";
import { gradeShip, type Verdict } from "./grade.ts";

type SavedRow = { case: string; sample: number; body: string | null };

const [, , results = ""] = process.argv;
if (!results) {
  console.error("usage: bun evals/ship-title/regrade.ts <results.json>");
  process.exit(1);
}

const rows: SavedRow[] = JSON.parse(readFileSync(results, "utf8"));
const failed: string[] = [];
for (const shipCase of SHIP_CASES) {
  const saved = rows.filter((row) => row.case === shipCase.id);
  if (!saved.length) {
    continue;
  }
  const verdicts: Verdict[] = saved.map((row) => gradeShip(row.body, shipCase));
  const passed = verdicts.filter((verdict) => verdict.pass).length;
  const result = caseFails(verdicts) ? "fail" : "pass";
  console.log(`${shipCase.id}: ${passed}/${verdicts.length} ${result}`);
  for (const verdict of verdicts.filter((each) => !each.pass)) {
    console.log(`  - ${verdict.failures.join("; ")}`);
  }
  if (result === "fail") {
    failed.push(shipCase.id);
  }
}
process.exit(failed.length ? 1 : 0);
