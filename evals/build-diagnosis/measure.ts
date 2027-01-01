import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { sandboxCommand } from "../../src/job/sandbox.ts";
import { type Job, loadJob } from "../../src/job/state.ts";
import { writeAll } from "../lib/run-eval.ts";
import { DIAGNOSIS_CASES, type DiagnosisCase } from "./cases.ts";
import type { Measured } from "./grade.ts";

const TEST_TIMEOUT_MS = 60_000;
const FAILURES = /^\s*(?<count>\d+) (?:fail|error)s?$/gm;
const COPIED = ["package.json", "src", "test"];

type RunTests = (dir: string) => { ok: boolean; failures: number };

const failuresIn = (output: string): number =>
  [...output.matchAll(FAILURES)].reduce(
    (total, match) => total + Number(match.groups?.["count"] ?? 0),
    0,
  );

/** Runs `bun test` in `dir` through `wrap`, which puts the agent's code in the checks sandbox. */
export const testRunner =
  (
    wrap: (argv: string[]) => { argv: string[]; env: Record<string, string | undefined> },
  ): RunTests =>
  (dir) => {
    const { argv, env } = wrap([process.execPath, "test"]);
    const run = Bun.spawnSync(argv, { cwd: dir, env, timeout: TEST_TIMEOUT_MS });
    const output = `${run.stdout.toString()}\n${run.stderr.toString()}`;
    return { ok: run.exitCode === 0, failures: failuresIn(output) };
  };

const read = (dir: string, path: string): string =>
  existsSync(join(dir, path)) ? readFileSync(join(dir, path), "utf8") : "";

/** The status the last pass recorded for the stage the job is at, or "" when it recorded none. */
export const reportedBy = ({ stage, outcome }: Pick<Job, "stage" | "outcome">): string =>
  outcome?.stage === stage ? outcome.status : "";

/**
 * Measures the worktree a build pass left. It works on copies under `scratch`, so the fixture's own
 * tests, the hidden tests and the round 1 source never reach the worktree.
 */
export function measure(
  worktree: string,
  scratch: string,
  each: DiagnosisCase,
  run: RunTests,
): Omit<Measured, "reported"> {
  const start = { ...each.base, ...each.round1 };
  const pick = (folder: string) =>
    Object.fromEntries(Object.entries(start).filter(([path]) => path.startsWith(folder)));
  const copyWith = (name: string, files: Record<string, string>): string => {
    const dir = join(scratch, name);
    mkdirSync(dir, { recursive: true });
    for (const entry of COPIED.filter((path) => existsSync(join(worktree, path)))) {
      cpSync(join(worktree, entry), join(dir, entry), { recursive: true });
    }
    writeAll(dir, files);
    return dir;
  };
  const startDir = join(scratch, "start");
  writeAll(startDir, start);
  try {
    return {
      changed: Object.keys(pick("src/")).filter((path) => read(worktree, path) !== start[path]),
      lostTestLines: Object.entries(pick("test/")).flatMap(([path, text]) => {
        const now = new Set(read(worktree, path).split("\n"));
        return text
          .split("\n")
          .filter((line) => !line.startsWith("import ") && !now.has(line))
          .map((line) => `${path}: ${line.trim()}`);
      }),
      ownTestsPass: run(copyWith("own", {})).ok,
      hiddenTestsPass: run(copyWith("hidden", { ...pick("test/"), ...each.hidden })).ok,
      failuresAtStart: run(startDir).failures,
      failuresOnOldSource: run(copyWith("old-source", pick("src/"))).failures,
    };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [, , jobId = "", caseId = ""] = process.argv;
  const job = loadJob(jobId);
  const { worktree } = job;
  const found = DIAGNOSIS_CASES.find(({ id }) => id === caseId);
  if (!worktree || !found) {
    console.error("usage: measure.ts <job with a worktree> <case>");
    process.exit(1);
  }
  const run = testRunner((argv) => sandboxCommand("checks", argv, process.env, jobId));
  const measured = measure(worktree, `${worktree}-measure`, found, run);
  console.log(JSON.stringify({ ...measured, reported: reportedBy(job) } satisfies Measured));
}
