// Which agent is running this CLI, so the page can say who is working in it.
import { spawnSync } from "node:child_process";
import { basename } from "node:path";

const AGENTS: [RegExp, string][] = [
  [/claude/i, "Claude Code"],
  [/kiro/i, "Kiro"],
  [/opencode/i, "OpenCode"],
];
const RUNTIMES = /^(node|bun)$/;
const ANCESTOR_HOPS_MAX = 12;
const NAME_LENGTH_MAX = 30;
const INIT_PID = 1;
const UNKNOWN_AGENT = "An agent";

type Process = { pid: number; ppid: number; program: string };

/** First agent named by a program name, nearest ancestor first. Arguments are ignored: a shell wrapper can mention any agent's folder. */
export function nameFrom(programs: string[]): string | undefined {
  for (const program of programs) {
    const hit = AGENTS.find(([pattern]) => pattern.test(program));
    if (hit) {
      return hit[1];
    }
  }
  return undefined;
}

const clean = (name: string) =>
  name
    .replace(/[^\w .-]/g, "")
    .slice(0, NAME_LENGTH_MAX)
    .trim();

/** Every process as pid, parent and program name, from one `ps` call. The program may contain spaces, so it is the rest of the line. */
function processTable(): Map<number, Process> {
  const { stdout } = spawnSync("ps", ["-A", "-o", "pid=,ppid=,comm="], { encoding: "utf8" });
  const table = new Map<number, Process>();
  for (const line of stdout.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (match) {
      table.set(Number(match[1]), {
        pid: Number(match[1]),
        ppid: Number(match[2]),
        program: basename(match[3] ?? ""),
      });
    }
  }
  return table;
}

/** A script run by node or bun shows as "node" or "bun". Its own name is the first argument. */
function scriptName(pid: number): string | undefined {
  const { stdout } = spawnSync("ps", ["-o", "args=", "-p", String(pid)], { encoding: "utf8" });
  const script = stdout.trim().split(/\s+/)[1];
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
  if (process.env["CLAUDECODE"]) {
    return "Claude Code";
  }
  return nameFrom(ancestors()) ?? UNKNOWN_AGENT;
}
