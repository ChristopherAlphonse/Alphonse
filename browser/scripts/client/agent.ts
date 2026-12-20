import { spawnSync } from "node:child_process";
import { basename } from "node:path";

const KIRO = /kiro/i;
const KIRO_NAME = "Kiro";
const RUNTIMES = /^(node|bun)$/;
const ANCESTOR_HOPS_MAX = 12;
const NAME_LENGTH_MAX = 30;
const INIT_PID = 1;
const UNKNOWN_AGENT = "An agent";

type Process = { pid: number; ppid: number; program: string };

export const nameFrom = (programs: string[]): string | undefined =>
  programs.some((program) => KIRO.test(program)) ? KIRO_NAME : undefined;

const clean = (name: string) =>
  name
    .replace(/[^\w .-]/g, "")
    .slice(0, NAME_LENGTH_MAX)
    .trim();

function processTable(): Map<number, Process> {
  const { stdout } = spawnSync("ps", ["-A", "-o", "pid=,ppid=,comm="], { encoding: "utf8" });
  const table = new Map<number, Process>();
  for (const line of stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (match) {
      const [, pid = "", ppid = "", program = ""] = match;
      table.set(Number(pid), { pid: Number(pid), ppid: Number(ppid), program: basename(program) });
    }
  }
  return table;
}

function scriptName(pid: number): string | undefined {
  const { stdout } = spawnSync("ps", ["-o", "args=", "-p", String(pid)], { encoding: "utf8" });
  const [, script] = stdout.trim().split(/\s+/);
  return script ? basename(script) : undefined;
}

function ancestors(): string[] {
  const table = processTable();
  const programs: string[] = [];
  let pid = process.ppid;
  for (let hop = 0; hop < ANCESTOR_HOPS_MAX && pid > INIT_PID; hop++) {
    const entry = table.get(pid);
    if (!entry) {
      break;
    }
    programs.push(
      RUNTIMES.test(entry.program) ? (scriptName(pid) ?? entry.program) : entry.program,
    );
    pid = entry.ppid;
  }
  return programs;
}

export function agentName(): string {
  const chosen = clean(process.env["BROWSE_AGENT"] ?? "");
  if (chosen) {
    return chosen;
  }
  return nameFrom(ancestors()) ?? UNKNOWN_AGENT;
}
