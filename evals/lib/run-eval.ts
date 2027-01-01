import {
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
import { EXIT } from "../../src/lib/errors.ts";
import { HARNESSES, type Harness } from "../../src/tick/core/env.ts";
import { folderSpent } from "./spent.ts";
import { type BaselineRow, type Graded, type Row, caseFails, summarize } from "./summary.ts";

const REPO = join(import.meta.dir, "..", "..");
const DEFAULT_SAMPLES = 3;
const JSON_INDENT = 2;

/** One eval: the fixture each case starts from, the stage it runs, and how its output is graded. */
export type Eval<Case extends { id: string; control?: boolean }> = {
  name: string;
  /** The stage to run. Leave it out to run the one `prepare` moved the job to. */
  stage?: string;
  jobId: string;
  cases: Case[];
  /** Fills the empty git repo at `root`. `config.json` is already written. */
  prepare: (root: string, each: Case) => void;
  /** What the pass produced, as text a saved run can be graded from again, or null for nothing. */
  artifact: (root: string, each: Case) => string | null;
  artifactFile: string;
  grade: (artifact: string | null, each: Case) => Graded;
};

const env = (root: string): Record<string, string | undefined> => ({
  ...process.env,
  ALPHONSE_ROOT: root,
  ALPHONSE_NO_WATCH: "1",
  ALPHONSE_NO_SETUP: "1",
});

/** Runs a command with `root` as the Alphonse project and returns its stdout. Throws when it fails. */
export function sh(root: string, argv: string[]): string {
  const run = Bun.spawnSync(argv, { cwd: root, env: env(root) });
  if (run.exitCode !== 0) {
    throw new Error(`${argv.join(" ")} failed in ${root}: ${run.stderr.toString().trim()}`);
  }
  return run.stdout.toString();
}

export const alphonse = (root: string, bin: "job" | "tick", args: string[]): string =>
  sh(root, [process.execPath, join(REPO, "bin", `${bin}.ts`), ...args]);

export function writeAll(dir: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}

/** Makes one case's temp project: a git repo set up for `cli`, filled by the eval's `prepare`. */
export function makeFixture<Case extends { id: string }>(
  cli: Harness,
  each: Case,
  prepare: (root: string, each: Case) => void,
): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "alphonse-eval-")));
  sh(root, ["git", "init", "-q", "-b", "main"]);
  sh(root, ["git", "config", "user.email", "eval@example.invalid"]);
  sh(root, ["git", "config", "user.name", "Eval"]);
  writeAll(join(root, ".planning", "alphonse"), {
    "config.json": JSON.stringify({ harness: cli }),
  });
  prepare(root, each);
  return root;
}

const runsDir = (root: string): string => join(root, ".planning", "alphonse", "runs");

function keep(root: string, into: string, file: string, artifact: string | null): void {
  const runs = runsDir(root);
  mkdirSync(into, { recursive: true });
  for (const name of existsSync(runs) ? readdirSync(runs) : []) {
    cpSync(join(runs, name), join(into, name));
  }
  if (artifact !== null) {
    writeFileSync(join(into, file), artifact);
  }
}

function readOptions<Case extends { id: string }>(name: string, all: Case[]) {
  const { values } = parseArgs({
    options: {
      out: { type: "string" },
      cli: { type: "string", default: "claude" },
      case: { type: "string" },
      samples: { type: "string", default: String(DEFAULT_SAMPLES) },
      baseline: { type: "string" },
    },
  });
  const refuse = (message: string): never => {
    console.error(
      `${message}\nusage: bun evals/${name}/run.ts --out <dir> [--cli claude|opencode|kiro] [--case id,id] [--samples n] [--baseline <results.json>]`,
    );
    process.exit(1);
  };
  const out = values.out ?? refuse("--out is required");
  const cli =
    HARNESSES.find((each) => each === values.cli) ?? refuse(`unknown --cli ${values.cli}`);
  const samples = Number(values.samples);
  if (!Number.isInteger(samples) || samples < 1) {
    refuse("--samples must be a whole number of at least 1");
  }
  const wanted = values.case?.split(",").filter(Boolean) ?? [];
  const unknown = wanted.filter((id) => !all.some((each) => each.id === id));
  if (unknown.length) {
    refuse(`unknown --case ${unknown.join(", ")}`);
  }
  const baseline: BaselineRow[] | null = values.baseline
    ? JSON.parse(readFileSync(values.baseline, "utf8"))
    : null;
  if (baseline && !Array.isArray(baseline)) {
    refuse(`${values.baseline} is not a results.json from an earlier run`);
  }
  const cases = wanted.length ? all.filter((each) => wanted.includes(each.id)) : all;
  return { out, cli, samples, baseline, cases };
}

/**
 * Runs an eval from the command line: every sample of every case. `results.json` and `summary.md`
 * are written again after each sample, so a run that is cut short still shows what it spent.
 */
export function runEval<Case extends { id: string; control?: boolean }>(spec: Eval<Case>): never {
  const { out, cli, samples, baseline, cases } = readOptions(spec.name, spec.cases);
  mkdirSync(out, { recursive: true });
  if (baseline) {
    writeFileSync(join(out, "baseline.json"), JSON.stringify(baseline, null, JSON_INDENT));
  }
  const rows: Row[] = [];
  const save = (): string => {
    const summary = summarize({ name: spec.name, cli, samples, cases, rows, baseline });
    writeFileSync(join(out, "results.json"), JSON.stringify(rows, null, JSON_INDENT));
    writeFileSync(join(out, "summary.md"), summary);
    return summary;
  };
  for (const each of cases) {
    for (let sample = 1; sample <= samples; sample++) {
      const root = makeFixture(cli, each, spec.prepare);
      try {
        alphonse(root, "tick", ["install", cli]);
        const pass = Bun.spawnSync(
          [process.execPath, join(import.meta.dir, "pass.ts"), cli, spec.jobId, spec.stage ?? ""],
          { cwd: root, env: env(root), stdout: "inherit", stderr: "inherit" },
        );
        const body = spec.artifact(root, each);
        keep(root, join(out, each.id, String(sample)), spec.artifactFile, body);
        const verdict = spec.grade(body, each);
        const exit = pass.exitCode ?? EXIT.fail;
        const spent = folderSpent(runsDir(root));
        rows.push({ case: each.id, sample, cli, exit, verdict, body, spent });
        save();
        console.log(
          `${each.id} #${sample}: ${verdict.pass ? "pass" : `fail: ${verdict.failures.join("; ")}`}`,
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  }
  console.log(save());
  const isFailed = cases.some(({ id }) =>
    caseFails(rows.filter((row) => row.case === id).map(({ verdict }) => verdict)),
  );
  process.exit(isFailed ? 1 : 0);
}
