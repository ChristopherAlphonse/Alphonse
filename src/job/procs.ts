// Agent process scans, orphan cleanup, and the stage-time report. Ported from bin/job (Phase 6d).
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ProcessGone, alive, killGroup, procStart, procTable, terminate } from "../lib/compat.ts";
import { need } from "../lib/errors.ts";
import { obj, txt } from "../lib/value.ts";

const startOf = (value: unknown): number | string | null =>
  typeof value === "string" || typeof value === "number" ? value : null;
import { cmdPrune } from "./commands.ts";
import { auditedState } from "./logic.ts";
import { exeName } from "./owners.ts";
import { STATE, TERMINAL, audit, auditLines, config, now } from "./state.ts";

const AGENT_CLIS = new Set(["claude", "opencode", "opencode-pty", "kiro", "kiro-cli"]);
const runDir = join(STATE, "run");
const records = (suffix = ".json"): string[] =>
  existsSync(runDir)
    ? readdirSync(runDir)
        .filter((name) => name.endsWith(suffix))
        .sort()
        .map((name) => join(runDir, name))
    : [];

type Row = [label: string, pid: number, ppid: number, command: string];

/** Managed groups, the ps table, and a row for each agent CLI that is not in a recorded group. */
function scanAgents(): { managed: Set<number>; table: ReturnType<typeof procTable>; rows: Row[] } {
  const managed = new Set<number>();
  for (const rec of records()) {
    try {
      const record = obj(JSON.parse(readFileSync(rec, "utf8")));
      const pgid = Number(record["pgid"]);
      if (alive(pgid, startOf(record["start"]))) {
        managed.add(pgid);
        console.log(
          `managed    pgid ${pgid}  ${txt(record["harness"] ?? "?")}  owner ${txt(record["tick"])}`,
        );
      }
    } catch {
      continue;
    }
  }
  const table = procTable();
  const mine = new Set<number>();
  for (let pid = process.pid; table.has(pid) && !mine.has(pid); pid = table.get(pid)?.ppid ?? 0) {
    mine.add(pid);
  }
  mine.delete(1); // launchd is everyone's ancestor, so it would call every detached process yours
  const rows: Row[] = [...table]
    .sort(([leftPid], [rightPid]) => leftPid - rightPid)
    .filter(([, proc]) => AGENT_CLIS.has(exeName(proc.command)) && !managed.has(proc.pgid))
    .map(([pid, proc]) => [
      mine.has(pid) || mine.has(proc.ppid) ? "yours" : "UNMANAGED",
      pid,
      proc.ppid,
      proc.command,
    ]);
  return { managed, table, rows };
}

/** Every agent CLI running on this machine and who owns it. Read-only: it never signals anything. */
export function cmdProcs(): void {
  const { managed, rows } = scanAgents();
  for (const [label, pid, ppid, command] of rows) {
    const out = Bun.spawnSync([
      "lsof",
      "-a",
      "-p",
      String(pid),
      "-d",
      "cwd",
      "-Fn",
    ]).stdout.toString();
    const cwd =
      out
        .split("\n")
        .find((line) => line.startsWith("n"))
        ?.slice(1) ?? "?";
    console.log(
      `${label.padEnd(10)} pid ${pid}  ppid ${ppid}  since ${String(procStart(pid))}  cwd ${cwd}\n           ${command.slice(0, 160)}`,
    );
  }
  for (const blockFile of records(".block").filter((file) =>
    file.split("/").pop()?.startsWith("auth-"),
  )) {
    const stem = (blockFile.split("/").pop() ?? "").replace(/\.block$/, "");
    console.log(
      `BLOCKED    ${stem.slice(5)} refused its login: sign in yourself, then rm ${blockFile}`,
    );
  }
  console.log(`${managed.size} managed group(s), ${rows.length} other agent process(es)`);
}

/** Stop one UNMANAGED agent process and its children, only when config.json says `"unmanaged": "stop"`. */
export function cmdStopProc(pid: string): void {
  need(
    config()["unmanaged"] === "stop",
    'refused: set "unmanaged": "stop" in .planning/alphonse/config.json to let Alphonse stop an unmanaged process',
  );
  need(/^\d+$/.test(pid), "stop-proc takes a pid");
  const { table, rows } = scanAgents();
  need(
    rows.some((row) => row[0] === "UNMANAGED" && row[1] === Number(pid)),
    `${pid} is not a listed UNMANAGED agent process`,
  );
  const victims: number[] = [];
  const todo = [Number(pid)];
  while (todo.length) {
    const cur = todo.pop() ?? 0;
    victims.push(cur);
    todo.push(...[...table].filter(([, proc]) => proc.ppid === cur).map(([child]) => child));
  }
  for (const victim of [...victims].reverse()) {
    try {
      terminate(victim);
    } catch (error) {
      if (
        !(error instanceof ProcessGone) &&
        !(error instanceof Error && "code" in error && error.code === "EPERM")
      ) {
        throw error;
      }
    }
  }
  audit(
    "stop-proc",
    "",
    `SIGTERM [${victims.join(", ")}] (${(table.get(Number(pid))?.command ?? "").slice(0, 80)})`,
  );
  Bun.sleepSync(2000);
  const left = victims.filter((victim) => procStart(victim));
  console.log(
    `stopped ${victims.length - left.length} of ${victims.length}${left.length ? `; still running: [${left.join(", ")}]. Stop them yourself.` : ""}`,
  );
}

function killGroupHard(pgid: number): void {
  for (const hard of [false, true]) {
    try {
      killGroup(pgid, hard);
    } catch {
      return; // gone, or macOS answering EPERM for a group that is only a zombie now
    }
    Bun.sleepSync(hard ? 0 : 2000);
  }
}

/** Stop agent groups whose tick is gone, then prune finished jobs' worktrees. */
export function cmdCleanup(): void {
  for (const rec of records()) {
    let pgid: number;
    let start: unknown;
    let runRecord: ReturnType<typeof obj>;
    try {
      runRecord = obj(JSON.parse(readFileSync(rec, "utf8")));
      pgid = Number(runRecord["pgid"]);
      start = runRecord["start"];
      if (!Number.isInteger(pgid) || !("tick" in runRecord) || !("start" in runRecord)) {
        throw new TypeError("bad record");
      }
    } catch {
      rmSync(rec, { force: true });
      continue;
    }
    if (alive(Number(runRecord["tick"]), startOf(runRecord["tick_start"]))) {
      continue; // its tick is still running the pass
    }
    if (alive(pgid, startOf(start))) {
      killGroupHard(pgid);
      audit("cleanup", "", `stopped orphan agent group ${pgid}`);
      console.log(`stopped orphan agent group ${pgid}`);
    }
    rmSync(rec, { force: true });
  }
  cmdPrune();
}

const secs = (ts: string): number => Date.parse(ts) / 1000;

/** Each job's (stage, seconds spent in it), walked from the audit log. The stage a job is in now runs to now. */
function stageSpans(lines: ReturnType<typeof auditLines>): [string, string, number][] {
  const entered = new Map<string, [string, number]>();
  const spans: [string, string, number][] = [];
  const jobs = [
    ...new Set(
      lines
        .map((entry) => entry["job"])
        .filter((jobId): jobId is string => typeof jobId === "string" && jobId !== ""),
    ),
  ];
  const all = [
    ...lines,
    ...jobs.map((jobId) => ({ job: jobId, action: "now", actor: "", ts: now() })),
  ];
  for (const entry of all) {
    const jid = entry["job"];
    if (typeof jid !== "string" || !jid) {
      continue;
    }
    const stage = auditedState(jid, [entry]).stage;
    if (stage && entry["action"] !== "now" && entered.get(jid)?.[0] === stage) {
      continue; // `create` then `start` name the same first stage
    }
    if (entry["action"] === "now" || stage) {
      const was = entered.get(jid);
      if (was) {
        spans.push([jid, was[0], secs(txt(entry["ts"])) - was[1]]);
      }
      if (stage && !TERMINAL.has(stage)) {
        entered.set(jid, [stage, secs(txt(entry["ts"]))]);
      } else {
        entered.delete(jid);
      }
    }
  }
  return spans;
}

/** Where the time goes: per stage, how many jobs passed through it and how long they stayed. */
export function cmdTimes(): void {
  const by = new Map<string, number[]>();
  for (const [, stage, duration] of stageSpans(auditLines())) {
    by.set(stage, [...(by.get(stage) ?? []), duration]);
  }
  if (!by.size) {
    console.log("no stage moves in the audit log yet");
    return;
  }
  const fmt = (duration: number): string =>
    duration >= 3600 ? `${(duration / 3600).toFixed(1)}h` : `${Math.round(duration / 60)}m`;
  console.log(
    `${"stage".padEnd(14)}${"visits".padStart(7)}${"median".padStart(9)}${"max".padStart(9)}${"total".padStart(9)}`,
  );
  const sum = (ts: number[]) => ts.reduce((total, value) => total + value, 0);
  for (const [stage, list] of [...by].sort(([, left], [, right]) => sum(right) - sum(left))) {
    const ts = [...list].sort((left, right) => left - right);
    console.log(
      `${stage.padEnd(14)}${String(ts.length).padStart(7)}${fmt(ts[Math.floor(ts.length / 2)] ?? 0).padStart(9)}${fmt(ts.at(-1) ?? 0).padStart(9)}${fmt(sum(ts)).padStart(9)}`,
    );
  }
  console.log(
    "needs-human and spec include time waiting on you; a stage visited more than once per job looped back.",
  );
}
