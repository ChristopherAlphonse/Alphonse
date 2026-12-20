import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const TERMINAL = new Set(["ready", "rejected"]); // mirrors bin/job
const HUMAN = new Set(["needs-human"]);
const SHOWN = 2;
const FIRST_USER_ARG = 2;
const NOT_FOUND = -1;
const NEXT_ARG = 1;

type Job = { id?: unknown; stage: string; round?: unknown; progress?: unknown };

function findRoot(start: string): string | null {
  for (let dir = start; ; dir = dirname(dir)) {
    if (isDir(join(dir, ".planning", "alphonse"))) {
      return dir;
    }
    if (dirname(dir) === dir) {
      return null;
    }
  }
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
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

function isJob(value: unknown): value is Job {
  return (
    typeof value === "object" &&
    value !== null &&
    "stage" in value &&
    typeof value.stage === "string"
  );
}

const truthy = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== 0 && value !== "" && value !== false;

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
  const count = (stage: string) => jobs.filter((job) => job.stage === stage).length;
  const active = jobs.filter((job) => !TERMINAL.has(job.stage) && !HUMAN.has(job.stage));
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

function startFolder(argv: string[]): string {
  const at = argv.indexOf("--root");
  if (at !== NOT_FOUND) {
    return resolve(argv[at + NEXT_ARG] ?? "");
  }
  return resolve(process.env["ALPHONSE_ROOT"] || process.cwd());
}

function main(argv: string[]): void {
  try {
    const root = findRoot(realpathSync(startFolder(argv)));
    if (root) {
      console.log(summary(readJobs(root)));
    }
  } catch {
    // a status line must never print a traceback
  }
}

if (import.meta.main) {
  main(process.argv.slice(FIRST_USER_ARG));
}
