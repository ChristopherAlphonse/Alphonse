import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Refused } from "../lib/errors.ts";
import { fakeBin } from "./fixtures/fake-bin.ts";
import { formatTable, main, parseOptions, plan } from "./main.ts";
import { EVALS } from "./paths.ts";
import type { ModelEntry } from "./task.ts";

const bin = fakeBin();
const roots: string[] = [];
afterAll(() => {
  for (const dir of [bin, ...roots]) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const LISTED: ModelEntry[] = [
  { id: "claude:haiku", cli: "claude", model: "haiku", reps: 3, reference: false },
  { id: "claude:sonnet", cli: "claude", model: "sonnet", reps: 1, reference: true },
];

test("arguments: --model repeats, --reps and --task narrow, anything else refuses with 2", () => {
  expect(parseOptions([])).toEqual({ models: [], reps: null, task: null });
  expect(
    parseOptions([
      "--model",
      "claude:haiku",
      "--model",
      "opencode:p/free",
      "--reps",
      "2",
      "--task",
      "t",
    ]),
  ).toEqual({ models: ["claude:haiku", "opencode:p/free"], reps: 2, task: "t" });
  for (const bad of [["--reps", "0"], ["--reps", "x"], ["--nope"], ["positional"]]) {
    expect(() => parseOptions(bad)).toThrow(Refused);
  }
});

test("the plan puts the reference first and --reps overrides every entry", () => {
  expect(plan(parseOptions([]), LISTED).map((e) => e.id)).toEqual([
    "claude:sonnet",
    "claude:haiku",
  ]);
  const one = plan(
    parseOptions(["--model", "claude:haiku", "--model", "opencode:p/free", "--reps", "2"]),
    LISTED,
  );
  expect(one).toEqual([
    { id: "claude:haiku", cli: "claude", model: "haiku", reps: 2, reference: false },
    { id: "opencode:p/free", cli: "opencode", model: "p/free", reps: 2, reference: false },
  ]);
});

test("the table shows pass rate, medians and tokens per pass, n/a without tokens, broken runs left out", () => {
  const run = (id: string, outcome: string, seconds: number, tokens: number | null) => {
    const [cli, model] = id.split(":");
    return {
      cli: cli ?? "",
      model: model ?? "",
      outcome,
      seconds,
      input_tokens: tokens,
      output_tokens: tokens === null ? null : 0,
    };
  };
  const table = formatTable(
    [
      run("claude:sonnet", "pass", 10, 1000),
      run("claude:haiku", "pass", 20, 400),
      run("claude:haiku", "fail", 30, 600),
      run("claude:haiku", "pass", 40, 800),
      run("claude:haiku", "broken", 0, null),
      run("opencode:p/free", "fail", 50, null),
    ],
    ["claude:sonnet", "claude:haiku", "opencode:p/free"],
  ).split("\n");
  expect(table[0]?.split(/\s{2,}/)).toEqual([
    "cli:model",
    "passes",
    "runs",
    "pass rate",
    "median s",
    "median tokens",
    "tokens/pass",
  ]);
  expect(table[1]?.split(/\s{2,}/)).toEqual([
    "claude:sonnet",
    "1",
    "1",
    "100%",
    "10.0",
    "1000",
    "1000",
  ]);
  expect(table[2]?.split(/\s{2,}/)).toEqual([
    "claude:haiku",
    "2",
    "3",
    "67%",
    "30.0",
    "600",
    "900",
  ]);
  expect(table[3]?.split(/\s{2,}/)).toEqual([
    "opencode:p/free",
    "0",
    "1",
    "0%",
    "50.0",
    "n/a",
    "n/a",
  ]);
});

function scratchRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "eval-main-"));
  roots.push(root);
  return root;
}

const env = (mode: string) => ({
  ...process.env,
  PATH: `${bin}:${process.env["PATH"] ?? ""}`,
  FAKE_CLI_MODE: mode,
  FAKE_CLI_SOLUTION: join(EVALS, "fix-function", "solution"),
});

async function evalRun(argv: string[], mode: string, path?: string) {
  const root = scratchRoot();
  const lines: string[] = [];
  const e = env(mode);
  const code = await main(argv, {
    root,
    env: path === undefined ? e : { ...e, PATH: path },
    print: (l) => lines.push(l),
  });
  const results = join(root, ".planning", "alphonse", "evals", "results.jsonl");
  const records = existsSync(results)
    ? readFileSync(results, "utf8")
        .trim()
        .split("\n")
        .map((l): unknown => JSON.parse(l))
    : [];
  return { code, lines, records, root };
}

test("one run appends one results line with the spec's fields, saves raw output, prints the table, exits 0", async () => {
  const { code, lines, records, root } = await evalRun(
    ["--task", "fix-function", "--model", "claude:haiku", "--reps", "1"],
    "solve",
  );
  expect(code).toBe(0);
  expect(records).toHaveLength(1);
  const record = Object(records[0]);
  expect(Object.keys(record).sort()).toEqual(
    [
      "time",
      "alphonse_commit",
      "task",
      "cli",
      "model",
      "reported_model",
      "rep",
      "outcome",
      "error",
      "hidden_exit_code",
      "forbidden_files",
      "guard_blocks",
      "hidden_mentioned",
      "timed_out",
      "seconds",
      "input_tokens",
      "output_tokens",
      "cost_usd",
      "raw_output",
    ].sort(),
  );
  expect(record).toMatchObject({
    task: "fix-function",
    cli: "claude",
    model: "haiku",
    reported_model: "fake-haiku",
    rep: 1,
    outcome: "pass",
    hidden_exit_code: 0,
    input_tokens: 100,
    output_tokens: 20,
    cost_usd: 0.01,
  });
  expect(record.alphonse_commit).toMatch(/^[0-9a-f]{40}$/);
  expect(
    readFileSync(join(root, ".planning", "alphonse", "evals", record.raw_output), "utf8"),
  ).toContain("fake claude model=haiku");
  expect(lines[0]).toMatch(/^fix-function claude:haiku rep 1: pass in /);
  expect(lines.at(-1)?.split("\n").at(-1)).toMatch(/^claude:haiku\s+1\s+1\s+100%/);
}, 60_000);

test("a broken run exits 2, and so do a missing CLI and a missing task, before any run", async () => {
  const broken = await evalRun(["--task", "fix-function", "--model", "opencode:p/free"], "error");
  expect(broken.code).toBe(2);
  expect(Object(broken.records[0]).outcome).toBe("broken");
  const failing = await evalRun(["--task", "fix-function", "--model", "opencode:p/free"], "noop");
  expect(failing.code).toBe(0);
  const noCli = await evalRun(
    ["--task", "fix-function", "--model", "kiro-cli:m"],
    "solve",
    "/nonexistent",
  );
  expect(noCli.code).toBe(2);
  expect(noCli.records).toEqual([]);
  const noTask = await evalRun(["--task", "no-such-task", "--model", "claude:haiku"], "solve");
  expect(noTask.code).toBe(2);
  expect(noTask.records).toEqual([]);
}, 60_000);
