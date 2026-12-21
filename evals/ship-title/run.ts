import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { HARNESSES } from "../../src/tick/core/env.ts";
import { SHIP_CASES, SHIP_DIFF, SHIP_JOB_FILES, type ShipCase } from "./cases.ts";
import { caseFails, gradeShip, type Verdict } from "./grade.ts";

type Row = {
  case: string;
  sample: number;
  cli: string;
  exit: number;
  verdict: Verdict;
  body: string | null;
};

const REPO = join(import.meta.dir, "..", "..");
const BIN = (name: string): string => join(REPO, "bin", `${name}.ts`);
const DEFAULT_SAMPLES = 3;
const JOB_ID = "fx-ship";
const JSON_INDENT = 2;
const USAGE =
  "usage: bun evals/ship-title/run.ts --out <dir> [--cli claude|opencode|kiro] [--case id,id] [--samples n] [--baseline <results.json>]";

const { values } = parseArgs({
  options: {
    out: { type: "string" },
    cli: { type: "string", default: "claude" },
    case: { type: "string" },
    samples: { type: "string", default: String(DEFAULT_SAMPLES) },
    baseline: { type: "string" },
  },
});

function refuse(message: string): never {
  console.error(`${message}\n${USAGE}`);
  process.exit(1);
}

const out = values.out ?? refuse("--out is required");
const cli = HARNESSES.find((each) => each === values.cli) ?? refuse(`unknown --cli ${values.cli}`);
const samples = Number(values.samples);
if (!Number.isInteger(samples) || samples < 1) {
  refuse("--samples must be a whole number of at least 1");
}
const wanted = values.case?.split(",").filter(Boolean) ?? [];
const unknown = wanted.filter((id) => !SHIP_CASES.some((each) => each.id === id));
if (unknown.length) {
  refuse(`unknown --case ${unknown.join(", ")}`);
}
const cases = wanted.length ? SHIP_CASES.filter((each) => wanted.includes(each.id)) : SHIP_CASES;
const baseline: Row[] | null = values.baseline
  ? JSON.parse(readFileSync(values.baseline, "utf8"))
  : null;
if (baseline && !Array.isArray(baseline)) {
  refuse(`${values.baseline} is not a results.json from an earlier run`);
}

const env = (root: string): Record<string, string | undefined> => ({
  ...process.env,
  ALPHONSE_ROOT: root,
  ALPHONSE_NO_WATCH: "1",
  ALPHONSE_NO_SETUP: "1",
});

function sh(cwd: string, argv: string[], root = cwd): void {
  const run = Bun.spawnSync(argv, { cwd, env: env(root) });
  if (run.exitCode !== 0) {
    throw new Error(`${argv.join(" ")} failed in ${cwd}: ${run.stderr.toString().trim()}`);
  }
}

function writeAll(dir: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}

function fixture(shipCase: ShipCase): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "alphonse-eval-")));
  sh(root, ["git", "init", "-q", "-b", "main"]);
  sh(root, ["git", "config", "user.email", "eval@example.invalid"]);
  sh(root, ["git", "config", "user.name", "Eval"]);
  for (const subject of shipCase.history.toReversed()) {
    appendFileSync(join(root, "CHANGES.txt"), `${subject}\n`);
    sh(root, ["git", "add", "-A"]);
    sh(root, ["git", "commit", "-q", "-m", subject]);
  }
  writeAll(root, SHIP_DIFF);
  writeAll(join(root, ".planning", "alphonse"), {
    "config.json": JSON.stringify({ harness: cli }),
  });
  sh(root, [process.execPath, BIN("job"), "create", JOB_ID, "Retry limit", "--quick"]);
  writeAll(join(root, ".planning", "alphonse", "jobs", JOB_ID), SHIP_JOB_FILES(shipCase.brief));
  sh(root, [process.execPath, BIN("tick"), "install", cli]);
  return root;
}

function keep(root: string, into: string): string | null {
  const jobDir = join(root, ".planning", "alphonse", "jobs", JOB_ID);
  const runs = join(root, ".planning", "alphonse", "runs");
  mkdirSync(into, { recursive: true });
  for (const name of existsSync(runs) ? readdirSync(runs) : []) {
    cpSync(join(runs, name), join(into, name));
  }
  const body = join(jobDir, "pr-body.md");
  if (!existsSync(body)) {
    return null;
  }
  cpSync(body, join(into, "pr-body.md"));
  return readFileSync(body, "utf8");
}

mkdirSync(out, { recursive: true });
if (baseline) {
  writeFileSync(join(out, "baseline.json"), JSON.stringify(baseline, null, JSON_INDENT));
}
const rows: Row[] = [];
for (const shipCase of cases) {
  for (let sample = 1; sample <= samples; sample++) {
    const root = fixture(shipCase);
    try {
      const pass = Bun.spawnSync(
        [process.execPath, join(import.meta.dir, "pass.ts"), cli, JOB_ID],
        {
          cwd: root,
          env: env(root),
          stdout: "inherit",
          stderr: "inherit",
        },
      );
      const body = keep(root, join(out, shipCase.id, String(sample)));
      const verdict = gradeShip(body, shipCase);
      rows.push({ case: shipCase.id, sample, cli, exit: pass.exitCode, verdict, body });
      console.log(
        `${shipCase.id} #${sample}: ${verdict.pass ? "pass" : `fail: ${verdict.failures.join("; ")}`}`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
}

const verdictsOf = (from: Row[], id: string): Verdict[] =>
  from.filter((row) => row.case === id).map((row) => row.verdict);
const failed = cases.filter((shipCase) => caseFails(verdictsOf(rows, shipCase.id)));
const resultOf = (verdicts: Verdict[]): string => {
  if (!verdicts.length) {
    return "none";
  }
  return caseFails(verdicts) ? "fail" : "pass";
};
const summary = [
  `# ship-title on ${cli}, ${samples} sample(s) per case`,
  "",
  "| Case | Passed samples | Result | Baseline |",
  "| ---- | -------------- | ------ | -------- |",
  ...cases.map((shipCase) => {
    const verdicts = verdictsOf(rows, shipCase.id);
    const passed = verdicts.filter((verdict) => verdict.pass).length;
    const before = baseline ? verdictsOf(baseline, shipCase.id) : [];
    const label = shipCase.control ? `${shipCase.id} (control)` : shipCase.id;
    return `| ${label} | ${passed}/${verdicts.length} | ${resultOf(verdicts)} | ${resultOf(before)} |`;
  }),
  "",
  ...rows
    .filter((row) => !row.verdict.pass)
    .map(
      (row) =>
        `- ${row.case} #${row.sample} (exit ${row.exit}): ${row.verdict.failures.join("; ")}`,
    ),
  "",
].join("\n");
writeFileSync(join(out, "results.json"), JSON.stringify(rows, null, JSON_INDENT));
writeFileSync(join(out, "summary.md"), summary);
console.log(summary);
process.exit(failed.length ? 1 : 0);
