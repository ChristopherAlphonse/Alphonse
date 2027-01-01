import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { appendFileSync, existsSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { answer, inRoot, jobCli, makeRoot, removeRoot, src } from "../../tick/test/fixture.ts";
import { type Usage, spentText, totalUsage } from "../usage.ts";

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

type Run = {
  source?: string;
  job?: string;
  stage?: string;
  harness?: string;
  events: object[];
  end?: boolean;
  exit?: number;
};

function writeRun(
  root: string,
  id: string,
  { source = "stage", job, stage, harness = "claude", events, end = true, exit = 0 }: Run,
) {
  const head = { alphonse: "run", source, harness, job, stage };
  const all = [
    { ...head, pid: DEAD_PID, start: "2026-12-26T10:00:00Z" },
    ...events,
    ...(end ? [{ alphonse: "end", exit, end: "2026-12-26T10:01:00Z" }] : []),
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

const dbPath = (root: string): string => join(root, ".planning", "alphonse", "alphonse.db");

function savedRows(root: string): Usage[] {
  const db = new Database(dbPath(root), { readonly: true });
  try {
    return db.query<Usage, []>("SELECT * FROM usage ORDER BY run").all();
  } finally {
    db.close();
  }
}

const LEGACY_ROW = {
  run: "2026-12-01T10-00-00Z-1",
  job: "fx-1",
  stage: "build",
  model: "claude-haiku-5-5",
  input: 3000,
  cached: 40_000,
  output: 500,
  credits: null,
  cost: 0.25,
};

/** The `usage` table as it was before the columns that start at `harness`. */
function writeLegacyDb(root: string): void {
  const db = new Database(dbPath(root), { create: true, strict: true });
  db.run("PRAGMA journal_mode = WAL");
  db.run(
    `CREATE TABLE usage (
       run TEXT PRIMARY KEY, job TEXT NOT NULL, stage TEXT NOT NULL, model TEXT NOT NULL,
       input INTEGER NOT NULL, cached INTEGER NOT NULL, output INTEGER NOT NULL,
       credits REAL, cost REAL
     )`,
  );
  db.query(
    "INSERT INTO usage VALUES ($run, $job, $stage, $model, $input, $cached, $output, $credits, $cost)",
  ).run(LEGACY_ROW);
  db.close();
}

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
  const free: Usage = {
    run: "r",
    job: "j",
    stage: "build",
    model: "",
    input: 1000,
    cached: 0,
    output: 400,
    credits: null,
    cost: 0,
    harness: "claude",
    source: "stage",
    cache_write: 5000,
    requests: 1,
    first_context: 6000,
    peak_context: 6000,
    compactions: 0,
    sub_compactions: null,
    sub_cost: null,
    duration_ms: 1000,
    exit: 0,
    outcome: "done",
  };
  expect(spentText(totalUsage([free]))).toBe("6k tokens");
  expect(spentText(totalUsage([]))).toBe("");
});

const claudeMessage = (id: string, read: number, write: number) => ({
  type: "assistant",
  message: {
    id,
    usage: {
      input_tokens: 10,
      cache_read_input_tokens: read,
      cache_creation_input_tokens: write,
      output_tokens: 5,
    },
    content: [],
  },
});

test("every CLI saves the same row shape, and what it cannot report stays empty", () => {
  const root = project();
  writeRun(root, "2026-12-26T10-00-00Z-1", {
    job: "fx-1",
    stage: "build",
    events: [claudeMessage("m1", 0, 500), ...claudeRun("claude-haiku-5-5", 0.25)],
  });
  writeRun(root, "2026-12-26T10-00-00Z-2", {
    job: "fx-1",
    stage: "build",
    harness: "opencode",
    events: [
      {
        type: "step_finish",
        sessionID: "ses_a",
        part: {
          cost: 0.1,
          tokens: { input: 100, output: 5, reasoning: 2, cache: { read: 40, write: 7 } },
        },
      },
    ],
  });
  writeRun(root, "2026-12-26T10-00-00Z-3", {
    job: "fx-1",
    stage: "build",
    harness: "kiro",
    exit: 1,
    events: kiroRun(1.5),
  });
  jobCli(root, ["cost"]);
  const same = { job: "fx-1", stage: "build", source: "stage", duration_ms: 60_000 };
  const noSubagentFigures = { sub_compactions: null, sub_cost: null };
  expect(savedRows(root)).toEqual([
    {
      ...same,
      ...noSubagentFigures,
      run: "2026-12-26T10-00-00Z-1",
      harness: "claude",
      model: "claude-haiku-5-5",
      input: 1000,
      cached: 40_000,
      cache_write: 2000,
      output: 500,
      credits: null,
      cost: 0.25,
      requests: 1,
      first_context: 510,
      peak_context: 510,
      compactions: 0,
      exit: 0,
      outcome: "done",
    },
    {
      ...same,
      ...noSubagentFigures,
      run: "2026-12-26T10-00-00Z-2",
      harness: "opencode",
      model: "",
      input: 100,
      cached: 40,
      cache_write: 7,
      output: 7,
      credits: null,
      cost: 0.1,
      requests: 1,
      first_context: 147,
      peak_context: 147,
      compactions: null,
      exit: 0,
      outcome: "done",
    },
    {
      ...same,
      ...noSubagentFigures,
      run: "2026-12-26T10-00-00Z-3",
      harness: "kiro",
      model: "",
      input: 0,
      cached: 0,
      cache_write: null,
      output: 0,
      credits: 1.5,
      cost: null,
      requests: null,
      first_context: null,
      peak_context: null,
      compactions: 0,
      exit: 1,
      outcome: "failed",
    },
  ]);
});

test("a run without a job is saved with its source, and stays out of every job's cost", () => {
  const root = project();
  writeRun(root, "2026-12-26T10-00-00Z-1", {
    source: "probe",
    events: claudeRun("claude-opus-5-5", 0.18),
  });
  expect(jobCli(root, ["cost"]).out).toContain("no finished runs recorded yet");
  writeRun(root, "2026-12-26T10-00-00Z-2", {
    source: "chat",
    job: "",
    events: claudeRun("claude-opus-5-5", 0.3),
  });
  writeRun(root, "2026-12-26T10-00-00Z-3", {
    job: "fx-1",
    stage: "build",
    events: claudeRun("claude-haiku-5-5", 0.25),
  });
  expect(rowsOf(jobCli(root, ["cost"]).out).slice(1)).toEqual([
    "fx-1 1 3k 40k 500 $0.25",
    "total 1 3k 40k 500 $0.25",
  ]);
  expect(savedRows(root).map(({ source, job, cost }) => [source, job, cost])).toEqual([
    ["probe", "", 0.18],
    ["chat", "", 0.3],
    ["stage", "fx-1", 0.25],
  ]);
});

test("an interrupted pass has its row straight away: tokens so far, no cost, and no exit code", () => {
  const root = project();
  const step = {
    type: "step_finish",
    sessionID: "ses_a",
    part: { cost: 0.1, tokens: { input: 100, output: 5, cache: { read: 40, write: 7 } } },
  };
  inRoot(
    root,
    `import { appendFileSync } from "node:fs";
     import { interruptRun, openRun } from ${src("job/runs.ts")};
     const path = openRun({ source: "stage", harness: "opencode", job: "fx-1", stage: "build" }, process.pid);
     appendFileSync(path, ${JSON.stringify(JSON.stringify(step))});
     interruptRun(path);`,
  );
  const [row] = savedRows(root);
  expect(row).toMatchObject({
    outcome: "interrupted",
    input: 100,
    cached: 40,
    cache_write: 7,
    requests: 1,
    cost: null,
    exit: null,
  });
  expect(row?.duration_ms).toBeNumber();
});

test("the outcome follows the exit code, and a run with no end line was interrupted", () => {
  const root = project();
  const ends = [{ exit: 0 }, { exit: 1 }, { exit: 124 }, { exit: -15 }, { end: false }];
  for (const [index, end] of ends.entries()) {
    writeRun(root, `2026-12-26T10-00-00Z-${index + 1}`, { job: "fx-1", events: [], ...end });
  }
  jobCli(root, ["cost"]);
  expect(savedRows(root).map(({ outcome, duration_ms }) => [outcome, duration_ms])).toEqual([
    ["done", 60_000],
    ["failed", 60_000],
    ["timed-out", 60_000],
    ["failed", 60_000],
    ["interrupted", null],
  ]);
});

test("a run first read before its end line was written is corrected once that line is there", () => {
  const root = project();
  const id = "2026-12-26T10-00-00Z-1";
  const cut = { job: "fx-1", stage: "build", events: claudeRun("claude-haiku-5-5", 0.25) };
  writeRun(root, id, { ...cut, end: false });
  jobCli(root, ["cost"]);
  expect(savedRows(root)[0]).toMatchObject({ outcome: "interrupted", cost: null });
  const end = JSON.stringify({ alphonse: "end", exit: 0, end: "2026-12-26T10:01:00Z" });
  appendFileSync(join(runsDir(root), `${id}.jsonl`), `${end}\n`);
  jobCli(root, ["cost"]);
  expect(savedRows(root)).toHaveLength(1);
  expect(savedRows(root)[0]).toMatchObject({ outcome: "done", cost: 0.25 });
});

test("an old database keeps its rows, and they add up with new ones", () => {
  const root = project();
  writeLegacyDb(root);
  writeRun(root, LEGACY_ROW.run, {
    job: "fx-1",
    stage: "build",
    events: claudeRun("claude-haiku-5-5", 9),
  });
  writeRun(root, "2026-12-26T10-00-00Z-1", {
    job: "fx-1",
    stage: "build",
    events: claudeRun("claude-haiku-5-5", 0.25),
  });
  const whileMigrating = jobCli(root, ["cost", "fx-1"]).out;
  const onceMigrated = jobCli(root, ["cost", "fx-1"]).out;
  expect(rowsOf(whileMigrating)[1]).toBe("build claude-haiku-5-5 2 6k 80k 1k $0.50");
  expect(onceMigrated).toBe(whileMigrating);
  const [old, recent] = savedRows(root);
  expect(old).toEqual({
    ...LEGACY_ROW,
    harness: null,
    source: null,
    cache_write: null,
    requests: null,
    first_context: null,
    peak_context: null,
    compactions: null,
    sub_compactions: null,
    sub_cost: null,
    duration_ms: null,
    exit: null,
    outcome: null,
  });
  expect(recent).toMatchObject({ harness: "claude", input: 1000, cache_write: 2000 });
});

test("processes that open an old database at the same moment all succeed", async () => {
  const PROCESSES = 8;
  const START_DELAY_MS = 400;
  const root = project();
  writeLegacyDb(root);
  const body = `import { savedUsage } from ${src("job/usage.ts")};
    while (Date.now() < ${Date.now() + START_DELAY_MS}) {}
    console.log(savedUsage("fx-1").length);`;
  const opened = await Promise.all(
    Array.from({ length: PROCESSES }, async () => {
      const child = Bun.spawn([process.execPath, "-e", body], {
        cwd: root,
        env: { ...process.env, ALPHONSE_ROOT: root },
        stderr: "pipe",
      });
      const [out, err] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ]);
      return `${out.trim()}${err}`;
    }),
  );
  expect(opened).toEqual(Array.from({ length: PROCESSES }, () => "1"));
  expect(savedRows(root)).toHaveLength(1);
});
