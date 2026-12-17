import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE, checkCommands } from "../../lib/config.ts";
import { EXIT, need } from "../../lib/errors.ts";
import { sourceAndTests } from "../logic/changes.ts";
import { enforce } from "../logic/enforce.ts";
import { justify } from "../logic/justify.ts";
import { oracleProblems } from "../logic/oracle.ts";
import { transitions } from "../logic/workflow.ts";
import { fingerprint, protectedHits } from "../repo/repo.ts";
import {
  CHECKS_FILE,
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

const dropFirstLine = (text: string): string => {
  const [, ...rest] = text.split("\n");
  return rest.length ? rest.join("\n") : text;
};

type Result = [name: string, ok: boolean, why: string, out: string];

function runCheck(
  cmd: string,
  cwd: string,
  env: Record<string, string | undefined>,
  limit: number,
): [boolean, string] {
  const result = Bun.spawnSync(["/bin/sh", "-c", cmd], {
    cwd,
    env,
    timeout: limit * MS_PER_SECOND,
  });
  if (result.exitedDueToTimeout) {
    return [false, `timed out after ${limit}s`];
  }
  return [result.exitCode === EXIT.ok, result.stdout.toString() + result.stderr.toString()];
}

function testsTouched(job: Job, cwd: string): Result {
  const [src, tests] = sourceAndTests(job, cwd);
  if (!src.length || tests.length) {
    return [
      "tests-touched",
      true,
      "",
      `source files changed: ${src.length}, test files changed: ${tests.length}`,
    ];
  }
  if (job.no_tests) {
    return ["tests-touched", true, "", `no test changed; build said why: ${job.no_tests}`];
  }
  return [
    "tests-touched",
    false,
    "no tests changed",
    `source changed but no test did: ${src.slice(0, SOURCE_FILES_SHOWN).join(", ")}\nAdd or change a test, or have build report \`job status <id> READY <why no test fits>\`.`,
  ];
}

function testsKept(job: Job, cwd: string): Result {
  const problems = oracleProblems(job, cwd);
  if (!problems.length) {
    return ["tests-kept", true, "", ""];
  }
  return [
    "tests-kept",
    false,
    "existing tests were weakened",
    `${problems.join("\n")}\nExisting tests are the oracle: add new tests instead of changing old ones. If the change is intended, name each path in spec.md and have the user approve the spec again.`,
  ];
}

const pct = (percent: number): string => String(Number(percent.toPrecision(PERCENT_DIGITS)));

/** Opt-in: {"command": ..., "min": 80}. The command prints the changed-line coverage; the last percentage counts. */
function coverageCheck(
  cov: unknown,
  cwd: string,
  env: Record<string, string | undefined>,
  limit: number,
): Result {
  const command = isObj(cov) ? cov["command"] : undefined;
  const min = isObj(cov) ? cov["min"] : undefined;
  need(
    typeof command === "string" &&
      command.trim() !== "" &&
      (min === undefined || typeof min === "number"),
    'coverage must be {"command": "<cmd>", "min": <percent>}',
  );
  const [ok, out] = runCheck(command, cwd, env, limit);
  const log = `$ ${command}\n${rtk(out).slice(-LOG_TAIL_CHARS)}`;
  const low = min ?? 0;
  const nums = [...out.matchAll(/(\d+(?:\.\d+)?)\s*%/g)];
  if (!ok) {
    return ["coverage", false, "coverage command failed", log];
  }
  if (!nums.length) {
    return ["coverage", false, "coverage printed no percentage", log];
  }
  const [, lastPercent] = nums.at(-1) ?? [];
  const got = Number(lastPercent);
  return [
    "coverage",
    got >= low,
    got >= low ? "" : `coverage ${pct(got)}% is under ${pct(low)}%`,
    `${log}\nchanged-line coverage: ${pct(got)}% (min ${pct(low)}%)`,
  ];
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
    results.push(["protected", false, `protected paths touched: ${hits.join(", ")}`, ""]);
  } else {
    const env: Record<string, string | undefined> = { ...process.env, ALPHONSE_BASE: baseOf(job) };
    delete env["ALPHONSE_HUMAN_KEY"];
    for (const [name, cmd] of Object.entries(cmds)) {
      const [ok, out] = runCheck(cmd, cwd, env, cfg.checks_timeout);
      results.push([
        name,
        ok,
        ok ? "" : `${name} failed`,
        `$ ${cmd}\n${rtk(out).slice(-LOG_TAIL_CHARS)}`,
      ]);
    }
    results.push(testsTouched(job, cwd));
    results.push(testsKept(job, cwd));
    if (cfg["coverage"]) {
      results.push(coverageCheck(cfg["coverage"], cwd, env, cfg.checks_timeout));
    }
  }
  const tree = fingerprint(cwd);
  const passed = results.every(([, ok]) => ok);
  const verdict = passed ? "PASS" : "FAIL";
  const reason = results
    .filter(([, ok]) => !ok)
    .map(([, , why]) => why)
    .join("; ");
  const rd = join(jobdir(jid), `round-${job.round}`);
  if (!existsSync(rd)) {
    mkdirSync(rd);
  }
  let head = `GATE: ${verdict}\nTREE: ${tree}\n${reason ? `REASON: ${reason}\n` : ""}`;
  head += results.map(([name, ok]) => `${name.toUpperCase()}: ${ok ? "PASS" : "FAIL"}\n`).join("");
  const body = results
    .filter(([, , , out]) => out)
    .map(([name, , , out]) => `\n## ${name}\n\n${out}\n`)
    .join("");
  writeFileSync(join(rd, CHECKS_FILE), `${head}${body}`);
  if (!passed) {
    const items: string[] = [];
    for (const [, ok, why, out] of results) {
      if (!ok) {
        items.push(why, ...firstErrors(dropFirstLine(out)).map((line) => `  ${line}`));
      }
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
  const forward = legal.find((stage) => stage !== "build" && stage !== "needs-human");
  const to = passed ? forward : "build";
  if (!to || !legal.includes(to)) {
    return;
  }
  const real = justify(job, "gate", to);
  job.stage = real;
  saveJob(job);
  audit("advance", job.id, `gate -> ${real}`);
  console.log(`${job.id}: gate -> ${real}`);
}
