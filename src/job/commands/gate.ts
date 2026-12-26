import { existsSync, mkdirSync } from "node:fs";
import { replaceFile } from "../../lib/plain-file.ts";
import { join } from "node:path";
import { CONFIG_FILE, checkCommands } from "../../lib/config.ts";
import { EXIT, need } from "../../lib/errors.ts";
import { sourceAndTests } from "../logic/changes.ts";
import { enforce } from "../logic/enforce.ts";
import { justify } from "../logic/justify.ts";
import { oracleProblems } from "../logic/oracle.ts";
import { REPAIR_STAGE, recordFailure, repairBrief } from "../logic/repair.ts";
import { silencedProblems } from "../logic/silenced.ts";
import { transitions } from "../logic/workflow.ts";
import { fingerprint, protectedHits } from "../repo/repo.ts";
import { sandboxCommand, stopSandbox } from "../sandbox.ts";
import {
  CHECKS_FILE,
  REPAIR_FILE,
  type Job,
  STATE,
  addLesson,
  audit,
  baseOf,
  config,
  firstErrors,
  jobdir,
  loadJob,
  repoOf,
  saveJob,
} from "../state.ts";
import { isObj } from "../../lib/value.ts";
import { rtk } from "../../lib/rtk.ts";

const MS_PER_SECOND = 1000;
// A check's log keeps only its tail: the failure is at the end, and the gate file stays readable.
const LOG_TAIL_CHARS = 4000;
const SOURCE_FILES_SHOWN = 10;
const PERCENT_DIGITS = 6;
const SILENCED_SHOWN = 20;

const dropFirstLine = (text: string): string => {
  const [, ...rest] = text.split("\n");
  return rest.length ? rest.join("\n") : text;
};

type Result = { name: string; ok: boolean; why: string; out: string; lesson: string[] };
type CheckRun = { ok: boolean; out: string };

const passing = (name: string, out: string): Result => ({
  name,
  ok: true,
  why: "",
  out,
  lesson: [],
});
const failing = (
  name: string,
  why: string,
  out: string,
  lesson = firstErrors(dropFirstLine(out)),
): Result => ({ name, ok: false, why, out, lesson });
const failingRule = (name: string, why: string, problems: string[], fix: string): Result =>
  failing(name, why, [...problems, fix].join("\n"), [...problems, fix]);

function runCheck(
  cmd: string,
  cwd: string,
  env: Record<string, string | undefined>,
  limit: number,
  jid: string,
): CheckRun {
  const command = sandboxCommand("checks", ["/bin/sh", "-c", cmd], env, jid);
  const result = Bun.spawnSync(command.argv, {
    cwd,
    env: command.env,
    timeout: limit * MS_PER_SECOND,
  });
  if (result.exitedDueToTimeout) {
    stopSandbox(command);
    return { ok: false, out: `timed out after ${limit}s` };
  }
  return {
    ok: result.exitCode === EXIT.ok,
    out: result.stdout.toString() + result.stderr.toString(),
  };
}

const TESTS_TOUCHED = "tests-touched";
const TESTS_KEPT = "tests-kept";
const CHECKS_KEPT = "checks-kept";
const COVERAGE = "coverage";
const PROTECTED = "protected";

function testsTouched(job: Job, cwd: string): Result {
  const [src, tests] = sourceAndTests(job, cwd);
  if (!src.length || tests.length) {
    return passing(
      TESTS_TOUCHED,
      `source files changed: ${src.length}, test files changed: ${tests.length}`,
    );
  }
  if (job.no_tests) {
    return passing(TESTS_TOUCHED, `no test changed; build said why: ${job.no_tests}`);
  }
  return failingRule(
    TESTS_TOUCHED,
    "no tests changed",
    [`source changed but no test did: ${src.slice(0, SOURCE_FILES_SHOWN).join(", ")}`],
    "Add or change a test, or have build report `job status <id> READY <why no test fits>`.",
  );
}

function testsKept(job: Job, cwd: string): Result {
  const problems = oracleProblems(job, cwd);
  if (!problems.length) {
    return passing(TESTS_KEPT, "");
  }
  return failingRule(
    TESTS_KEPT,
    "existing tests were weakened",
    problems,
    "Existing tests are the oracle: add new tests instead of changing old ones. If the change is intended, name each path in spec.md and have the user approve the spec again.",
  );
}

function checksKept(job: Job, cwd: string): Result {
  const problems = silencedProblems(job, cwd);
  if (!problems.length) {
    return passing(CHECKS_KEPT, "");
  }
  const hidden = problems.length - SILENCED_SHOWN;
  return failingRule(
    CHECKS_KEPT,
    "checks were silenced or work left unfinished",
    [...problems.slice(0, SILENCED_SHOWN), ...(hidden > 0 ? [`and ${hidden} more`] : [])],
    "Fix the code the check points at, handle the error, or finish the stub. Edit changed check settings back to what they were, and empty a new settings file. If it must stay, name each path in spec.md and have the user approve the spec again.",
  );
}

const pct = (percent: number): string => String(Number(percent.toPrecision(PERCENT_DIGITS)));

/** Opt-in: {"command": ..., "min": 80}. The command prints the changed-line coverage; the last percentage counts. */
function coverageCheck(
  cov: unknown,
  cwd: string,
  env: Record<string, string | undefined>,
  limit: number,
  jid: string,
): Result {
  const command = isObj(cov) ? cov["command"] : undefined;
  const min = isObj(cov) ? cov["min"] : undefined;
  need(
    typeof command === "string" &&
      command.trim() !== "" &&
      (min === undefined || typeof min === "number"),
    'coverage must be {"command": "<cmd>", "min": <percent>}',
  );
  const { ok, out } = runCheck(command, cwd, env, limit, jid);
  const log = `$ ${command}\n${rtk(out).slice(-LOG_TAIL_CHARS)}`;
  const low = min ?? 0;
  const nums = [...out.matchAll(/(\d+(?:\.\d+)?)\s*%/g)];
  if (!ok) {
    return failing(COVERAGE, "coverage command failed", log);
  }
  if (!nums.length) {
    return failing(COVERAGE, "coverage printed no percentage", log);
  }
  const [, lastPercent] = nums.at(-1) ?? [];
  const got = Number(lastPercent);
  const report = `${log}\nchanged-line coverage: ${pct(got)}% (min ${pct(low)}%)`;
  return got >= low
    ? passing(COVERAGE, report)
    : failing(COVERAGE, `coverage ${pct(got)}% is under ${pct(low)}%`, report);
}

export function cmdGate(jid: string): void {
  const job = loadJob(jid);
  enforce(job);
  need(job.stage === "gate" || job.stage === "ship", `${jid} is ${job.stage}, not gate or ship`);
  const cfg = config();
  const cmds = checkCommands(cfg);
  need(Object.keys(cmds).length, `set \`checks\` in ${join(STATE, CONFIG_FILE)}`);
  const cwd = job.worktree || repoOf(job);
  const results: Result[] = [];
  const hits = protectedHits(cwd, baseOf(job));
  if (hits.length) {
    results.push(failing(PROTECTED, `protected paths touched: ${hits.join(", ")}`, ""));
  } else {
    const env: Record<string, string | undefined> = { ...process.env, ALPHONSE_BASE: baseOf(job) };
    delete env["ALPHONSE_HUMAN_KEY"];
    for (const [name, cmd] of Object.entries(cmds)) {
      const { ok, out } = runCheck(cmd, cwd, env, cfg.checks_timeout, jid);
      const log = `$ ${cmd}\n${rtk(out).slice(-LOG_TAIL_CHARS)}`;
      results.push(ok ? passing(name, log) : failing(name, `${name} failed`, log));
    }
    results.push(testsTouched(job, cwd));
    results.push(testsKept(job, cwd));
    results.push(checksKept(job, cwd));
    if (cfg["coverage"]) {
      results.push(coverageCheck(cfg["coverage"], cwd, env, cfg.checks_timeout, jid));
    }
  }
  const tree = fingerprint(cwd);
  const passed = results.every(({ ok }) => ok);
  const verdict = passed ? "PASS" : "FAIL";
  const failed = results.filter(({ ok }) => !ok);
  const reason = failed.map(({ why }) => why).join("; ");
  const rd = join(jobdir(jid), `round-${job.round}`);
  if (!existsSync(rd)) {
    mkdirSync(rd);
  }
  let head = `GATE: ${verdict}\nTREE: ${tree}\n${reason ? `REASON: ${reason}\n` : ""}`;
  head += results
    .map(({ name, ok }) => `${name.toUpperCase()}: ${ok ? "PASS" : "FAIL"}\n`)
    .join("");
  const body = results
    .filter(({ out }) => out)
    .map(({ name, out }) => `\n## ${name}\n\n${out}\n`)
    .join("");
  replaceFile(join(rd, CHECKS_FILE), `${head}${body}`);
  if (!passed) {
    const items = failed.flatMap(({ why, lesson }) => [why, ...lesson.map((line) => `  ${line}`)]);
    if (job.stage === "gate") {
      recordFailure(job, failed);
      replaceFile(join(rd, REPAIR_FILE), repairBrief(job, cwd, failed));
    }
    addLesson(jid, `Round ${job.round}: gate failed after ${job.gate_for || "build"}`, items);
  }
  audit("gate", jid, verdict + (reason ? ` (${reason})` : ""));
  console.log(`GATE: ${verdict}${reason ? ` (${reason})` : ""}`);
  if (job.stage === "gate") {
    moveAfterGate(job, passed);
  }
}

function moveAfterGate(job: Job, passed: boolean): void {
  const legal = [...(transitions(job)["gate"] ?? [])];
  const forward = legal.find((stage) => stage !== REPAIR_STAGE && stage !== "needs-human");
  const to = passed ? forward : REPAIR_STAGE;
  if (!to || !legal.includes(to)) {
    return;
  }
  const real = justify(job, "gate", to);
  job.stage = real;
  saveJob(job);
  audit("advance", job.id, `gate -> ${real}`);
  console.log(`${job.id}: gate -> ${real}`);
}
