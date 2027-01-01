import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, inRoot, makeRoot, removeRoot, src } from "../../../src/tick/test/fixture.ts";
import { folderSpent, logPrice } from "../spent.ts";
import { LOGS, logText } from "./logs.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

function runsWith(logs: string[]): { root: string; dir: string; ids: string[] } {
  const root = makeRoot({ harness: "claude" });
  roots.push(root);
  const dir = join(root, ".planning", "alphonse", "runs");
  mkdirSync(dir, { recursive: true });
  const ids = logs.map((_, index) => `2026-12-26T10-00-0${index}Z-1`);
  for (const [index, log] of logs.entries()) {
    writeFileSync(join(dir, `${ids[index]}.jsonl`), log);
  }
  return { root, dir, ids };
}

for (const { name, harness, events, price } of LOGS) {
  test(`${harness}: ${name}`, () => {
    expect(logPrice(logText(harness, events))).toEqual(price);
  });
}

test("the board's own parser reads the same price from every log", () => {
  const { root, ids } = runsWith(LOGS.map(({ harness, events }) => logText(harness, events)));
  const read = answer(
    inRoot(
      root,
      `import { runDetail } from ${src("job/runs.ts")};
       const price = (id) => { const { cost, credits } = runDetail(id); return { cost, credits }; };
       console.log(JSON.stringify(${JSON.stringify(ids)}.map(price)));`,
    ),
  );
  expect(read).toEqual(LOGS.map(({ price }) => price));
});

test("every run log of a sample is added up, and one without a price is counted", () => {
  const { dir } = runsWith([
    logText("claude", [{ type: "result", total_cost_usd: 0.5 }]),
    logText("claude", [{ type: "result", total_cost_usd: 0.25 }]),
    logText("claude", [{ type: "assistant", message: {} }]),
  ]);
  writeFileSync(join(dir, "notes.txt"), '{"type":"result","total_cost_usd":9}');
  expect(folderSpent(dir)).toEqual({ cost: 0.75, credits: null, logs: 3, unpriced: 1 });
});

test("a sample that never started a run has no logs and no price", () => {
  const { root } = runsWith([]);
  expect(folderSpent(join(root, "missing"))).toEqual({
    cost: null,
    credits: null,
    logs: 0,
    unpriced: 0,
  });
});
