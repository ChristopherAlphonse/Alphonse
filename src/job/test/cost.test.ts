import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { answer, inRoot, jobCli, makeRoot, removeRoot, src } from "../../tick/test/fixture.ts";
import { spentText, totalUsage } from "../usage.ts";

const DEAD_PID = 999_999_999;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

function project(): string {
  const root = makeRoot({ harness: "claude" });
  roots.push(root);
  mkdirSync(join(root, ".planning", "alphonse", "runs"), { recursive: true });
  return root;
}

const runsDir = (root: string): string => join(root, ".planning", "alphonse", "runs");

type Run = { job: string; stage: string; harness?: string; events: object[]; end?: boolean };

function writeRun(root: string, id: string, { job, stage, harness, events, end = true }: Run) {
  const head = { alphonse: "run", source: "stage", harness: harness ?? "claude", job, stage };
  const all = [
    { ...head, pid: DEAD_PID, start: "2026-12-26T10:00:00Z" },
    ...events,
    ...(end ? [{ alphonse: "end", exit: 0, end: "2026-12-26T10:01:00Z" }] : []),
  ];
  writeFileSync(
    join(runsDir(root), `${id}.jsonl`),
    `${all.map((event) => JSON.stringify(event)).join("\n")}\n`,
  );
}

const claudeRun = (model: string, cost: number) => [
  { type: "system", subtype: "init", model },
  {
    type: "result",
    result: "done",
    total_cost_usd: cost,
    modelUsage: {
      [model]: {
        inputTokens: 1000,
        cacheReadInputTokens: 40_000,
        cacheCreationInputTokens: 2000,
        outputTokens: 500,
      },
    },
  },
];
const kiroRun = (value: number) => [
  { type: "metadata", data: { meteringUsage: [{ value, unit: "credit" }] } },
];

const rowsOf = (out: string): string[] =>
  out
    .trim()
    .split("\n")
    .map((line) => line.trim().replace(/\s+/g, " "));

test("job cost lists each job, and one job by stage and model", () => {
  const root = project();
  writeRun(root, "2026-12-26T10-00-00Z-1", {
    job: "fx-1",
    stage: "spec",
    events: claudeRun("claude-opus-5-5", 0.4),
  });
  for (const id of ["2026-12-26T10-01-00Z-1", "2026-12-26T10-02-00Z-1"]) {
    writeRun(root, id, {
      job: "fx-1",
      stage: "build",
      events: claudeRun("claude-haiku-5-5", 0.05),
    });
  }
  writeRun(root, "2026-12-26T10-03-00Z-1", {
    job: "fx-2",
    stage: "build",
    harness: "kiro",
    events: kiroRun(1.5),
  });
  expect(rowsOf(jobCli(root, ["cost"]).out)).toEqual([
    "job runs input cached output cost",
    "fx-1 3 9k 120k 2k $0.50",
    "fx-2 1 0 0 0 1.50 credits",
    "total 4 9k 120k 2k $0.50 + 1.50 credits",
  ]);
  expect(rowsOf(jobCli(root, ["cost", "fx-1"]).out)).toEqual([
    "stage model runs input cached output cost",
    "spec claude-opus-5-5 1 3k 40k 500 $0.40",
    "build claude-haiku-5-5 2 6k 80k 1k $0.10",
    "total 3 9k 120k 2k $0.50",
  ]);
});

test("a job with no runs says so, and a second argument is refused", () => {
  const root = project();
  expect(jobCli(root, ["cost"]).out).toContain("no finished runs recorded yet");
  expect(jobCli(root, ["cost", "fx-9"]).out).toContain("no finished runs recorded for fx-9");
  expect(jobCli(root, ["cost", "a", "b"]).err).toContain("usage: job cost [<id>]");
});

test("a run that was cut off is counted, and the total says it reported no cost", () => {
  const root = project();
  writeRun(root, "2026-12-26T10-00-00Z-1", {
    job: "fx-1",
    stage: "build",
    end: false,
    events: [{ type: "system", subtype: "init", model: "claude-haiku-5-5" }],
  });
  const { out } = jobCli(root, ["cost", "fx-1"]);
  expect(rowsOf(out)[1]).toBe("build claude-haiku-5-5 1 0 0 0 -");
  expect(out).toContain("1 of 1 run(s) reported no cost, so the cost leaves them out.");
});

test("a job's total survives its run logs being pruned or cleared, and is counted once", () => {
  const root = project();
  writeRun(root, "2026-12-25T10-00-00Z-1", {
    job: "fx-1",
    stage: "build",
    events: claudeRun("claude-haiku-5-5", 0.25),
  });
  const spent = answer(
    inRoot(
      root,
      `import { appendFileSync } from "node:fs";
       import { clearPreviousSessions, closeRun, openRun } from ${src("job/runs.ts")};
       import { savedUsage, spentText, totalUsage } from ${src("job/usage.ts")};
       const path = openRun({ source: "stage", harness: "claude", job: "fx-1", stage: "ship" }, ${DEAD_PID});
       appendFileSync(path, JSON.stringify({ type: "result", result: "ok", total_cost_usd: 0.5 }));
       closeRun(path, 0);
       const closed = spentText(totalUsage(savedUsage("fx-1")));
       clearPreviousSessions();
       console.log(JSON.stringify({ closed, cleared: spentText(totalUsage(savedUsage("fx-1"))) }));`,
    ),
  );
  expect(spent).toEqual({ closed: "$0.50", cleared: "$0.75" });
  expect(readdirSync(runsDir(root))).toHaveLength(1);
  expect(jobCli(root, ["cost", "fx-1"]).out).toContain("$0.75");
});

test("reading a total creates no database in a project that has none", () => {
  const root = project();
  expect(
    answer(
      inRoot(
        root,
        `import { savedUsage } from ${src("job/usage.ts")}; console.log(JSON.stringify(savedUsage("fx-1")));`,
      ),
    ),
  ).toEqual([]);
  expect(existsSync(join(root, ".planning", "alphonse", "alphonse.db"))).toBe(false);
});

test("a total falls back to tokens when the runs were free, and to nothing when none were reported", () => {
  const free = {
    run: "r",
    job: "j",
    stage: "build",
    model: "",
    input: 6000,
    cached: 0,
    output: 400,
    credits: null,
    cost: 0,
  };
  expect(spentText(totalUsage([free]))).toBe("6k tokens");
  expect(spentText(totalUsage([]))).toBe("");
});
