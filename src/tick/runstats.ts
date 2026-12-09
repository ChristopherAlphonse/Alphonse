import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { obj, txt } from "../lib/value.ts";
import { HELDOUT_RUNS, RUNS } from "./runlog.ts";

const VARIANT_CHARS = 12;
const PERCENT = 100;

export type Run = { harness: string; job: string; stage: string; passed: boolean; variant: string };
export type Tally = { runs: number; passed: number };

// The harness folder is the thing under test, so two runs share a variant only when every snapshotted file is identical.
export function variantOf(runDir: string): string {
  const dir = join(runDir, "harness");
  const hash = createHash("sha256");
  for (const name of existsSync(dir) ? readdirSync(dir).sort() : []) {
    hash.update(name).update(readFileSync(join(dir, name)));
  }
  return hash.digest("hex").slice(0, VARIANT_CHARS);
}

export function loadRuns(root: string): Run[] {
  if (!existsSync(root)) {
    return [];
  }
  return readdirSync(root)
    .sort()
    .flatMap((name) => {
      const file = join(root, name, "result.json");
      if (!existsSync(file)) {
        return [];
      }
      const rec = obj(JSON.parse(readFileSync(file, "utf8")));
      return [
        {
          harness: txt(rec["harness"]),
          job: txt(rec["job"]),
          stage: txt(rec["stage"]),
          passed: rec["passed"] === true,
          variant: variantOf(join(root, name)),
        },
      ];
    });
}

export function tally(runs: Run[]): Map<string, Tally> {
  const out = new Map<string, Tally>();
  for (const run of runs) {
    const key = `${run.harness} ${run.variant}`;
    const prev = out.get(key) ?? { runs: 0, passed: 0 };
    out.set(key, { runs: prev.runs + 1, passed: prev.passed + (run.passed ? 1 : 0) });
  }
  return out;
}

export function formatTally(table: Map<string, Tally>): string {
  if (!table.size) {
    return "no runs recorded";
  }
  return [...table]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, { runs, passed }]) => {
      const pct = Math.round((passed / runs) * PERCENT);
      return `${key}\t${passed}/${runs}\t${pct}%`;
    })
    .join("\n");
}

export function cmdStats(heldOut: boolean): void {
  console.log(formatTally(tally(loadRuns(heldOut ? HELDOUT_RUNS : RUNS))));
}
