// Print a one-line summary of the project's alphonse jobs. Read-only, never fails.
//
//   status [--root DIR]    summary for the project at DIR (default: ALPHONSE_ROOT, else the current folder)
//   status --claude        the same, as a Claude Code status line: reads its JSON on stdin to find the project
//
// Works under any harness: run it from a shell, `watch -n 5`, or a tmux status-right.
// `tick install claude` copies this file into the project and wires it into Claude Code's statusLine.
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const TERMINAL = new Set(["ready", "rejected"]); // mirrors bin/job
const HUMAN = new Set(["needs-human"]);
const SHOWN = 2;

type Job = { id?: unknown; stage: string; round?: unknown; progress?: unknown };

function findRoot(start: string): string | null {
  for (let d = start; ; d = dirname(d)) {
    if (isDir(join(d, ".planning", "alphonse"))) {
      return d;
    }
    if (dirname(d) === d) {
      return null;
    }
  }
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function readJobs(root: string): Job[] {
  const dir = join(root, ".planning", "alphonse", "jobs");
  if (!existsSync(dir)) {
    return [];
  }
  const jobs: Job[] = [];
  for (const name of readdirSync(dir).sort()) {
    try {
      const job: unknown = JSON.parse(readFileSync(join(dir, name, "job.json"), "utf8"));
      if (isJob(job)) {
        jobs.push(job);
      }
    } catch {
      continue;
    }
  }
  return jobs;
}

function isJob(v: unknown): v is Job {
  return typeof v === "object" && v !== null && "stage" in v && typeof v.stage === "string";
}

const truthy = (v: unknown): boolean =>
  v !== undefined && v !== null && v !== 0 && v !== "" && v !== false;

function label(job: Job): string {
  let out = `${truthy(job.id) ? String(job.id) : "?"} ${job.stage}`;
  if (truthy(job.round)) {
    out += ` r${String(job.round)}`;
  }
  const [done, total] = Array.isArray(job.progress) ? job.progress : [0, 0];
  if (truthy(total)) {
    out += ` ${String(done)}/${String(total)}`;
  }
  return out;
}

export function summary(jobs: Job[]): string {
  const count = (stage: string) => jobs.filter((j) => j.stage === stage).length;
  const active = jobs.filter((j) => !TERMINAL.has(j.stage) && !HUMAN.has(j.stage));
  const parts = active.slice(0, SHOWN).map(label);
  if (active.length > SHOWN) {
    parts.push(`+${active.length - SHOWN} more`);
  }
  if (count("needs-human")) {
    parts.push(`${count("needs-human")} need you`);
  }
  if (count("ready")) {
    parts.push(`${count("ready")} ready`);
  }
  return `alphonse: ${parts.length ? parts.join(" | ") : "idle"}`;
}

async function startFolder(argv: string[]): Promise<string> {
  const at = argv.indexOf("--root");
  if (at >= 0) {
    return resolve(argv[at + 1] ?? "");
  }
  if (argv.includes("--claude")) {
    const data: { workspace?: { current_dir?: string }; cwd?: string } = JSON.parse(
      (await Bun.stdin.text()) || "{}",
    );
    const where = data.workspace?.current_dir || data.cwd;
    if (where) {
      return resolve(where);
    }
  }
  return resolve(process.env["ALPHONSE_ROOT"] || process.cwd());
}

async function main(argv: string[]): Promise<void> {
  try {
    const root = findRoot(realpathSync(await startFolder(argv)));
    if (root) {
      console.log(summary(readJobs(root)));
    }
  } catch {
    // a status line must never print a traceback
  }
}

if (import.meta.main) {
  await main(process.argv.slice(2));
}
