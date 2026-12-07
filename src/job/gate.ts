
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkCommands } from "../lib/config.ts";
import { EXIT, need } from "../lib/errors.ts";
import { enforce, justify, sourceAndTests, transitions } from "./logic.ts";
import { fingerprint, protectedHits } from "./repo.ts";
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
  kv,
  loadJob,
  repoOf,
  saveJob,
} from "./state.ts";
import { isObj } from "../lib/value.ts";
import { rtk } from "../rtk.ts";

type Result = [name: string, ok: boolean, why: string, out: string];

function runCheck(
  cmd: string,
  cwd: string,
  env: Record<string, string | undefined>,
  limit: number,
): [boolean, string] {
  const r = Bun.spawnSync(["/bin/sh", "-c", cmd], { cwd, env, timeout: limit * 1000 });
  if (r.exitedDueToTimeout) {
    return [false, `timed out after ${limit}s`];
  }
  return [r.exitCode === EXIT.ok, r.stdout.toString() + r.stderr.toString()];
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
  const why = kv(join(jobdir(job.id), "build.md"))["NO-TESTS"];
  if (why) {
    return ["tests-touched", true, "", `no test changed; build.md says why: ${why}`];
  }
  return [
    "tests-touched",
    false,
    "no tests changed",
    `source changed but no test did: ${src.slice(0, 10).join(", ")}\nAdd or change a test, or put \`NO-TESTS: <reason>\` under the STATUS line of build.md.`,
  ];
}

const pct = (n: number): string => String(Number(n.toPrecision(6)));

/** Opt-in: {"command": ..., "min": 80}. The command prints the changed-line coverage; the last percentage counts. */
function coverageCheck(
  cov: unknown,
  cwd: string,
  env: Record<string, string | undefined>,
  limit: number,
): Result {
  const ok0 =
    isObj(cov) &&
    typeof cov["command"] === "string" &&
    cov["command"].trim() &&
    (cov["min"] === undefined || typeof cov["min"] === "number");
  need(ok0, 'coverage must be {"command": "<cmd>", "min": <percent>}');
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- shape checked just above
  const c = cov as { command: string; min?: number };
  const [ok, out] = runCheck(c.command, cwd, env, limit);
  const log = `$ ${c.command}\n${rtk(out).slice(-4000)}`;
  const low = c.min ?? 0;
  const nums = [...out.matchAll(/(\d+(?:\.\d+)?)\s*%/g)];
  if (!ok) {
    return ["coverage", false, "coverage command failed", log];
  }
  if (!nums.length) {
    return ["coverage", false, "coverage printed no percentage", log];
  }
  const got = Number(nums.at(-1)?.[1]);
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
  need(Object.keys(cmds).length, `set \`checks\` in ${join(STATE, "config.json")}`);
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
      results.push([name, ok, ok ? "" : `${name} failed`, `$ ${cmd}\n${rtk(out).slice(-4000)}`]);
    }
    results.push(testsTouched(job, cwd));
    if (cfg["coverage"]) {
      results.push(coverageCheck(cfg["coverage"], cwd, env, cfg.checks_timeout));
    }
  }
  const tree = fingerprint(cwd);
  const passed = results.every((r) => r[1]);
  const verdict = passed ? "PASS" : "FAIL";
  const reason = results
    .filter((r) => !r[1])
    .map((r) => r[2])
    .join("; ");
  const rd = join(jobdir(jid), `round-${job.round}`);
  if (!existsSync(rd)) {
    mkdirSync(rd);
  }
  let head = `GATE: ${verdict}\nTREE: ${tree}\n${reason ? `REASON: ${reason}\n` : ""}`;
  head += results.map(([name, ok]) => `${name.toUpperCase()}: ${ok ? "PASS" : "FAIL"}\n`).join("");
  const body = results
    .filter((r) => r[3])
    .map(([name, , , out]) => `\n## ${name}\n\n${out}\n`)
    .join("");
  writeFileSync(join(rd, CHECKS_FILE), `${head}${body}`);
  if (!passed) {
    const items: string[] = [];
    for (const [, ok, why, out] of results) {
      if (!ok) {
        items.push(
          why,
          ...firstErrors(out.includes("\n") ? out.slice(out.indexOf("\n") + 1) : out).map(
            (l) => `  ${l}`,
          ),
        );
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
  const forward = legal.find((x) => x !== "build" && x !== "needs-human");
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
