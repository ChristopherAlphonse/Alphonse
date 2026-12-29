import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

const TERMINAL = new Set(["ready", "failed", "rejected"]); // mirrors bin/job
const HUMAN = new Set(["needs-human"]);
const SHOWN = 2;
const PERCENT = 100;
const DEFAULT_WINDOW_TOKENS = 200_000;
const DEFAULT_COMPACT_PERCENT = 50;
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
  if (count("failed")) {
    parts.push(`${count("failed")} failed`);
  }
  if (count("ready")) {
    parts.push(`${count("ready")} ready`);
  }
  return `alphonse: ${parts.length ? parts.join(" | ") : "idle"}`;
}

type Start = { folder: string; transcript: string };

async function startFolder(argv: string[]): Promise<Start> {
  const at = argv.indexOf("--root");
  if (at !== NOT_FOUND) {
    return { folder: resolve(argv[at + NEXT_ARG] ?? ""), transcript: "" };
  }
  if (argv.includes("--claude")) {
    const data: { workspace?: { current_dir?: string }; cwd?: string; transcript_path?: string } =
      JSON.parse((await Bun.stdin.text()) || "{}");
    const where = data.workspace?.current_dir || data.cwd;
    if (where) {
      return { folder: resolve(where), transcript: data.transcript_path ?? "" };
    }
  }
  return { folder: resolve(process.env["ALPHONSE_ROOT"] || process.cwd()), transcript: "" };
}

const TAIL = 262_144;
const USAGE_KEYS = ["input_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"];

function contextTokens(transcript: string): number | null {
  try {
    const size = statSync(transcript).size;
    const len = Math.min(size, TAIL);
    const buf = Buffer.alloc(len);
    const fd = openSync(transcript, "r");
    try {
      readSync(fd, buf, 0, len, size - len);
    } finally {
      closeSync(fd);
    }
    for (const line of buf.toString().split("\n").reverse()) {
      try {
        const usage: unknown = JSON.parse(line)?.message?.usage;
        if (typeof usage === "object" && usage !== null) {
          const tokensFor = (key: string): number => {
            const value: unknown = Reflect.get(usage, key);
            return typeof value === "number" ? value : 0;
          };
          return USAGE_KEYS.reduce((sum, key) => sum + tokensFor(key), 0);
        }
      } catch {
        continue; // a half line at the cut, or a line with no usage
      }
    }
  } catch (err) {
    console.error("status: cannot read transcript usage", err);
  }
  return null;
}

export function gauge(
  tokens: number,
  config: { compact_window?: unknown; compact_at?: unknown },
): string {
  const pick = (value: unknown, fallback: number): number =>
    typeof value === "number" && value > 0 ? value : fallback;
  const pct = Math.round((tokens * PERCENT) / pick(config.compact_window, DEFAULT_WINDOW_TOKENS));
  return pct >= pick(config.compact_at, DEFAULT_COMPACT_PERCENT)
    ? `ctx ${pct}% - /clear to restart; open jobs reload from the handoff`
    : `ctx ${pct}%`;
}

function readConfig(root: string): { compact_window?: unknown; compact_at?: unknown } {
  try {
    const config: unknown = JSON.parse(
      readFileSync(join(root, ".planning", "alphonse", "config.json"), "utf8"),
    );
    return typeof config === "object" && config !== null ? config : {};
  } catch {
    return {};
  }
}

async function main(argv: string[]): Promise<void> {
  try {
    const start = await startFolder(argv);
    const root = findRoot(realpathSync(start.folder));
    if (root) {
      const used = start.transcript ? contextTokens(start.transcript) : null;
      const line = summary(readJobs(root));
      console.log(used === null ? line : `${line} | ${gauge(used, readConfig(root))}`);
    }
  } catch {
    // a status line must never print a traceback
  }
}

if (import.meta.main) {
  await main(process.argv.slice(FIRST_USER_ARG));
}
