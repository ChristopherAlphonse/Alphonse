import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Harness } from "../../../src/tick/core/env.ts";
import { answer, inRoot, makeRoot, removeRoot, src } from "../../../src/tick/test/fixture.ts";
import { folderSpent, logPrice } from "../spent.ts";

const DEAD_PID = 999_999_999;

/** One run log as Alphonse saves it: its header, the CLI's own events, then the end line. */
const logText = (harness: Harness, events: object[]): string =>
  [
    { alphonse: "run", source: "eval", harness, job: "fx-1", stage: "build", pid: DEAD_PID },
    ...events,
    { alphonse: "end", exit: 0, end: "2026-12-26T10:01:00Z" },
  ]
    .map((event) => `${JSON.stringify(event)}\n`)
    .join("");

const step = (sessionID: string, cost?: number) => ({
  type: "step_finish",
  sessionID,
  part: { tokens: { input: 4, output: 2 }, ...(cost !== undefined && { cost }) },
});
const metered = (value: number, unit = "credit") => ({
  type: "metadata",
  data: { meteringUsage: [{ value, unit }] },
});

type LogCase = {
  name: string;
  harness: Harness;
  events: object[];
  price: { cost: number | null; credits: number | null };
};

/** Invented logs, with the price each one reports. */
const LOGS: LogCase[] = [
  {
    name: "the last result holds the whole pass",
    harness: "claude",
    events: [
      { type: "result", result: "started a subagent", total_cost_usd: 0.2 },
      { type: "result", result: "done", total_cost_usd: 0.5 },
    ],
    price: { cost: 0.5, credits: null },
  },
  {
    name: "a stopped pass has no price",
    harness: "claude",
    events: [{ type: "assistant", message: { id: "m1", usage: { input_tokens: 4 } } }],
    price: { cost: null, credits: null },
  },
  {
    name: "steps are added up",
    harness: "opencode",
    events: [step("ses_main", 0.25), step("ses_main", 0.5)],
    price: { cost: 0.75, credits: null },
  },
  {
    name: "a free model reports 0, which is a price",
    harness: "opencode",
    events: [step("ses_main", 0)],
    price: { cost: 0, credits: null },
  },
  {
    name: "steps without a cost have no price",
    harness: "opencode",
    events: [step("ses_main")],
    price: { cost: null, credits: null },
  },
  {
    name: "credits are added up and stay credits",
    harness: "kiro",
    events: [metered(0.25), metered(0.5), metered(9, "token")],
    price: { cost: null, credits: 0.75 },
  },
  {
    name: "a stopped pass has no price",
    harness: "kiro",
    events: [{ type: "sessionUpdate", data: { update: { sessionUpdate: "tool_call" } } }],
    price: { cost: null, credits: null },
  },
];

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

test("kiro: an event that only says how full the context is has no price", () => {
  const event = { type: "metadata", data: { contextUsagePercentage: 12 } };
  expect(logPrice(logText("kiro", [event]))).toEqual({ cost: null, credits: null });
});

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
