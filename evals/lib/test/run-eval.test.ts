import { afterEach, expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeRoot } from "../../../src/tick/test/fixture.ts";
import { HARNESSES, type Harness } from "../../../src/tick/core/env.ts";

const TIMEOUT_MS = 60_000;
const EXECUTABLE = 0o755;
const EVALS = join(import.meta.dir, "..", "..");
const PROGRAMS = { claude: "claude", opencode: "opencode", kiro: "kiro-cli" } as const;
const PRICED_EVENT = {
  claude: { type: "result", result: "done", total_cost_usd: 0.5 },
  opencode: { type: "step_finish", sessionID: "ses_main", part: { cost: 0.5, tokens: {} } },
  kiro: { type: "metadata", data: { meteringUsage: [{ value: 0.5, unit: "credit" }] } },
} as const;
const TOTAL = { claude: "$0.500", opencode: "$0.500", kiro: "0.500 credits" } as const;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    removeRoot(dir);
  }
});

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "alphonse-eval-test-")));
  dirs.push(dir);
  return dir;
}

/** Runs an eval of three cases with a fake CLI: one priced, one stopped early, one that breaks the grader. */
function runFake(cli: Harness, caseIds: string[]) {
  const dir = tempDir();
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const program = join(bin, PROGRAMS[cli]);
  writeFileSync(
    program,
    `#!${process.execPath}
import { existsSync } from "node:fs";
if (process.argv.includes("--list-models")) { console.log('{"models":[]}'); process.exit(0); }
if (existsSync("stopped.txt")) { process.exit(1); }
console.log(${JSON.stringify(JSON.stringify(PRICED_EVENT[cli]))});
`,
  );
  chmodSync(program, EXECUTABLE);
  const script = join(dir, "eval.ts");
  const lib = JSON.stringify(join(EVALS, "lib", "run-eval.ts"));
  writeFileSync(
    script,
    `import { alphonse, runEval, sh, writeAll } from ${lib};
runEval({
  name: "demo",
  stage: "build",
  jobId: "fx-1",
  cases: [{ id: "priced" }, { id: "stopped" }, { id: "broken" }],
  prepare: (root, { id }) => {
    writeAll(root, { [id + ".txt"]: id, ".planning/alphonse/config.json": ${JSON.stringify(
      JSON.stringify({ harness: cli, sandbox: { enabled: false } }),
    )} });
    sh(root, ["git", "add", id + ".txt"]);
    sh(root, ["git", "commit", "-q", "-m", "feat: start"]);
    alphonse(root, "job", ["create", "fx-1", "Demo", "--quick"]);
  },
  artifact: (_root, { id }) => id,
  artifactFile: "out.txt",
  grade: (body) => {
    if (body === "broken") { throw new Error("the grader broke"); }
    return { pass: true, failures: [] };
  },
});
`,
  );
  const out = join(dir, "out");
  const argv = ["--out", out, "--cli", cli, "--samples", "1", "--case", caseIds.join(",")];
  const run = Bun.spawnSync([process.execPath, script, ...argv], {
    cwd: dir,
    env: { ...process.env, PATH: `${bin}:${process.env["PATH"] ?? ""}` },
  });
  const read = (name: string): string => readFileSync(join(out, name), "utf8");
  return { code: run.exitCode, err: run.stderr.toString(), read };
}

for (const cli of HARNESSES) {
  test(
    `an eval on ${cli} saves what each sample spent`,
    () => {
      const { code, err, read } = runFake(cli, ["priced", "stopped"]);
      expect({ code, err: code === 0 ? "" : err }).toEqual({ code: 0, err: "" });
      const unit = cli === "kiro" ? { cost: null, credits: 0.5 } : { cost: 0.5, credits: null };
      expect(JSON.parse(read("results.json"))).toMatchObject([
        { case: "priced", spent: { ...unit, logs: 1, unpriced: 0 } },
        { case: "stopped", spent: { cost: null, credits: null, logs: 1, unpriced: 1 } },
      ]);
      expect(read("summary.md")).toContain(`Spent: ${TOTAL[cli]} on 2 sample(s)`);
      expect(read("summary.md")).toContain("1 unpriced: stopped #1.");
    },
    TIMEOUT_MS,
  );
}

test(
  "a run that is cut short keeps the samples it finished",
  () => {
    const { code, err, read } = runFake("claude", ["priced", "broken"]);
    expect(code).not.toBe(0);
    expect(err).toContain("the grader broke");
    expect(JSON.parse(read("results.json"))).toMatchObject([{ case: "priced" }]);
    expect(read("summary.md")).toContain("Spent: $0.500 on 1 sample(s).");
  },
  TIMEOUT_MS,
);

test("ship-title grades saved rows again, with or without what they spent", () => {
  const file = join(tempDir(), "results.json");
  const old = { case: "unscoped-history", sample: 1, body: null };
  const spent = { cost: 0.5, credits: null, logs: 1, unpriced: 0 };
  writeFileSync(file, JSON.stringify([old, { ...old, sample: 2, spent }]));
  const run = Bun.spawnSync([process.execPath, join(EVALS, "ship-title", "regrade.ts"), file]);
  expect(run.stdout.toString()).toContain("unscoped-history: 0/2 fail");
  expect(run.stderr.toString()).toBe("");
});
