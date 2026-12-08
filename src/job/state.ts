// Job state and the read helpers every job command shares. Ported from bin/job (Phase 6a).
import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { die, need } from "../lib/errors.ts";
import { pyDumps } from "../lib/json.ts";
import { type Config, loadConfig } from "../lib/config.ts";
import { audit as writeAudit, now } from "../lib/time.ts";
import { type Obj, arr, isObj, obj } from "../lib/value.ts";

const RADIX_36 = 36;
const DEFAULT_ERROR_LINES = 4;
const ERROR_LINE_CHARS = 200;
const GLOB_PREFIX = "**/";

export const ROOT = realpathSync(resolve(process.env["ALPHONSE_ROOT"] || process.cwd()));
export const STATE = join(ROOT, ".planning", "alphonse");
export const JOBS = join(STATE, "jobs");
export const ARCHIVE = join(STATE, "archive");
export const SKILL_DIR = resolve(import.meta.dir, "..", "..");

export const BASE_REVIEWERS = ["code", "qa", "test"];
export const EXTRA_REVIEWERS = new Set(["architecture", "security"]);
export const SENSITIVE =
  /(^|\/)(auth|login|session|token|secret|crypt|permission|acl|rbac|oauth|jwt|password|\.env)[^/]*|(^|\/)(proxy|middleware)\.(ts|js)$/i;
export const CHECKS_FILE = "checks.md";
export const SPEC_FILE = "spec.md";
export const LESSONS_FILE = "lessons.md";
export const BUILD_REVIEW_FILE = "build-review.md";
export const HUMAN_STAGES = new Set(["needs-human"]);
export const TERMINAL = new Set(["ready", "rejected"]);
export const HASH_FILE = "human.sha256";
export const CHAT_HASH_FILE = "chat.sha256";
export const TEST_PATHS = [
  "test/**", "tests/**", "**/test/**", "**/tests/**", "**/__tests__/**", "spec/**", "**/spec/**",
  "**/*.test.*", "**/*.spec.*", "**/test_*.py", "**/*_test.py", "**/*_test.go", "**/*_spec.rb",
  "**/*Test.java", "**/*Test.kt", "**/*Test.cs", "**/*Tests.cs",
]; // oxfmt-ignore
export const SOURCE_SUFFIXES = new Set([
  ".py", ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".go", ".rs", ".java", ".kt", ".cs",
  ".rb", ".php", ".swift", ".c", ".cc", ".cpp", ".h", ".hpp", ".scala", ".ex", ".exs", ".vue", ".svelte",
]); // oxfmt-ignore

export type Review = {
  mode?: string;
  base_ref: string;
  head_ref: string;
  base: string;
  head: string;
};
export type Job = {
  id: string;
  title: string;
  stage: string;
  round: number;
  round_limit: number;
  reviewers: string[];
  polished: boolean;
  approvals: { spec?: string; spec_sha?: string };
  progress: number[];
  stack: string[];
  branch: string | null;
  worktree: string | null;
  commit: string | null;
  tip: string | null;
  started: string;
  ended: string | null;
  note: string;
  repo: string | null;
  route?: string;
  review?: Review;
  prove?: boolean;
  base_commit?: string;
  base_tip?: string;
  gate_for?: string;
  parked_from?: string;
  briefs?: Record<string, string>;
  activity?: { ts: string; text: string }[];
  review_blockers?: { file: string; text: string }[];
  review_job?: string;
  [extra: string]: unknown;
};

const isText = (value: unknown): value is string => typeof value === "string";
const isTextOrNull = (value: unknown): value is string | null => value === null || isText(value);
const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(isText);
const isNumberList = (value: unknown): value is number[] =>
  Array.isArray(value) && value.every((item) => typeof item === "number");

/** Checks every required field of Job. Optional fields are still checked where they are read. */
export function isJob(value: unknown): value is Job {
  if (!isObj(value)) {
    return false;
  }
  return (
    ["id", "title", "stage", "started", "note"].every((key) => isText(value[key])) &&
    ["branch", "worktree", "commit", "tip", "ended", "repo"].every((key) =>
      isTextOrNull(value[key]),
    ) &&
    typeof value["round"] === "number" &&
    typeof value["round_limit"] === "number" &&
    typeof value["polished"] === "boolean" &&
    isObj(value["approvals"]) &&
    isTextList(value["reviewers"]) &&
    isTextList(value["stack"]) &&
    isNumberList(value["progress"])
  );
}

/** Whether the current call comes from a person at the board. Set only around a board action. */
let human = false;
export const isHuman = (): boolean => human;
export function asHuman<Result>(fn: () => Result): Result {
  human = true;
  try {
    return fn();
  } finally {
    human = false;
  }
}

export const config = (): Config => loadConfig(STATE);
export const audit = (action: string, jid = "", detail = ""): void =>
  writeAudit(STATE, human ? "human" : "agent", action, jid, detail);
export { now };

export const jobdir = (jid: string): string => {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(jid)) {
    die(`bad job id '${jid}'`);
  }
  return join(JOBS, jid);
};

export function readJob(path: string): Job {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return die(`${path} is not valid JSON`);
  }
  need(
    isJob(parsed),
    `${path} is not a valid job: a required field is missing or has the wrong type`,
  );
  return parsed;
}

export function loadJob(jid: string): Job {
  const jobFile = join(jobdir(jid), "job.json");
  if (!existsSync(jobFile)) {
    die(`no job ${jid}`);
  }
  return readJob(jobFile);
}

export function saveJob(job: Job): void {
  const dir = jobdir(job.id);
  const tmp = join(dir, `.${process.pid}.${Math.random().toString(RADIX_36).slice(2)}.tmp`);
  writeFileSync(tmp, pyDumps(job, { indent: 2 }));
  renameSync(tmp, join(dir, "job.json"));
}

export function allJobs(): Job[] {
  if (!existsSync(JOBS)) {
    return [];
  }
  const jobs: Job[] = [];
  for (const name of readdirSync(JOBS).sort()) {
    const jobFile = join(JOBS, name, "job.json");
    if (!existsSync(jobFile)) {
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(readFileSync(jobFile, "utf8"));
      if (!isJob(parsed)) {
        console.error(`skipped ${jobFile}: not a valid job`);
        continue;
      }
      jobs.push(parsed);
    } catch {
      console.error(`skipped ${jobFile}: not valid JSON`);
    }
  }
  return jobs;
}

/** KEY: value lines at the top of a file, up to the first blank line. */
export function kv(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(path)) {
    return out;
  }
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (!line.trim()) {
      if (Object.keys(out).length) {
        break;
      }
      continue;
    }
    const match = /^([A-Z][A-Z0-9_ -]*):\s*(.*)/.exec(line);
    if (!match) {
      break;
    }
    out[(match[1] ?? "").trim()] = (match[2] ?? "").trim();
  }
  return out;
}

export const fileSha = (path: string): string =>
  createHash("sha256").update(readFileSync(path)).digest("hex");

/** The bullet items under a `## <title>` heading of a markdown file. */
export function sectionItems(path: string, title: string): string[] {
  const out: string[] = [];
  let inside = false;
  const want = new RegExp(`^#+\\s*${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "i");
  for (const line of existsSync(path) ? readFileSync(path, "utf8").split(/\r?\n/) : []) {
    if (/^#+\s/.test(line)) {
      inside = want.test(line.trim());
    } else if (inside && /^\s*[-*]\s+\S/.test(line)) {
      out.push(line.trim().slice(2).trim());
    }
  }
  return out;
}

/** The lines of a check's output most likely to say what broke, for lessons.md. */
export function firstErrors(out: string, keep = DEFAULT_ERROR_LINES): string[] {
  const lines = out
    .split(/\r?\n/)
    .map((line) => line.trim().slice(0, ERROR_LINE_CHARS))
    .filter(Boolean);
  const hits = lines.filter((line) => /error|fail|assert|exception|traceback|refused/i.test(line));
  return (hits.length ? hits : lines.slice(-keep)).slice(0, keep);
}

/** Append what failed to the job's lessons.md, so the next build round does not repeat it. */
export function addLesson(jid: string, title: string, items: string[]): void {
  const lessonsPath = join(jobdir(jid), LESSONS_FILE);
  const head = existsSync(lessonsPath)
    ? ""
    : "# Lessons from earlier rounds\n\nWhat failed before, newest last. Read it before you build.\n";
  const body =
    items
      .filter((item) => item.trim())
      .map((item) => `- ${item}`)
      .join("\n") || "- (no detail)";
  appendFileSync(lessonsPath, `${head}\n## ${title}\n\n${body}\n`);
}

/** Python fnmatch.fnmatchcase: `*` crosses slashes. */
function fnmatch(name: string, pat: string): boolean {
  let re = "";
  for (let index = 0; index < pat.length; index++) {
    const char = pat[index] ?? "";
    if (char === "*") {
      re += ".*";
    } else if (char === "?") {
      re += ".";
    } else if (char === "[") {
      let end = index + 1;
      if (pat[end] === "!") {
        end++;
      }
      if (pat[end] === "]") {
        end++;
      }
      while (end < pat.length && pat[end] !== "]") {
        end++;
      }
      if (end >= pat.length) {
        re += "\\[";
      } else {
        let stuff = pat.slice(index + 1, end).replaceAll("\\", "\\\\");
        if (stuff.startsWith("!")) {
          stuff = `^${stuff.slice(1)}`;
        } else if (stuff.startsWith("^")) {
          stuff = `\\${stuff}`;
        }
        re += `[${stuff}]`;
        index = end;
      }
    } else {
      re += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^(?:${re})$`, "s").test(name);
}

export function pathMatches(file: string, pats: string[]): boolean {
  const lowerFile = file.toLowerCase();
  return pats
    .map((pattern) => pattern.toLowerCase())
    .some(
      (pattern) =>
        fnmatch(lowerFile, pattern) ||
        fnmatch(
          lowerFile,
          pattern.startsWith(GLOB_PREFIX) ? pattern.slice(GLOB_PREFIX.length) : pattern,
        ),
    );
}

/** Python Path(f).suffix. */
export const suffix = (file: string): string => {
  const name = basename(file);
  const dot = name.lastIndexOf(".");
  return dot <= 0 || dot === name.length - 1 ? "" : name.slice(dot);
};

const STACK_RULES: [string, Set<string>, Set<string>][] = [
  [
    "typescript-strict-style",
    new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]),
    new Set(),
  ],
  [
    "vercel-react-best-practices",
    new Set([".tsx", ".jsx"]),
    new Set(["next.config.js", "next.config.mjs", "next.config.ts"]),
  ],
  [
    "nextjs-proxy-csp-hardening",
    new Set(),
    new Set(["proxy.ts", "proxy.js", "middleware.ts", "middleware.js"]),
  ],
  ["dotnet", new Set([".cs", ".csproj", ".sln", ".cshtml", ".razor"]), new Set()],
  ["python", new Set([".py", ".pyi"]), new Set(["pyproject.toml", "uv.lock"])],
  [
    "aws",
    new Set([".tf"]),
    new Set(["cdk.json", "serverless.yml", "serverless.yaml", "samconfig.toml"]),
  ],
];

/** Pick the stack skills from file suffixes and names, so no agent has to judge it. */
export function detectStack(files: string[]): string[] {
  const sufs = new Set(files.map((file) => suffix(file).toLowerCase()));
  const names = new Set(files.map((file) => basename(file)));
  return STACK_RULES.filter(
    ([, ss, ns]) =>
      [...sufs].some((fileSuffix) => ss.has(fileSuffix)) || [...names].some((name) => ns.has(name)),
  ).map(([skill]) => skill);
}

/** Which stack skill each kind of file in the diff calls for, e.g. *.ts -> typescript-strict-style. */
// Plain code-unit order, not localeCompare: the same on every machine, so the printed map never varies.
function byCodeUnit(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

export function stackMap(files: string[], off: Set<string>): string {
  const out = new Map<string, string[]>();
  for (const file of files) {
    const name = basename(file);
    const suf = suffix(file).toLowerCase();
    for (const [skill, sufs, ns] of STACK_RULES) {
      let key: string | null = null;
      if (ns.has(name)) {
        key = name;
      } else if (sufs.has(suf)) {
        key = `*${suf}`;
      }
      if (!key || off.has(skill)) {
        continue;
      }
      const list = out.get(key) ?? [];
      out.set(key, list);
      if (!list.includes(skill)) {
        list.push(skill);
      }
    }
  }
  return [...out]
    .filter(([, skills]) => skills.length)
    .sort(([left], [right]) => byCodeUnit(left, right))
    .map(([pattern, skills]) => `${pattern} -> ${skills.join(", ")}`)
    .join("; ");
}

export const repoOf = (job: Job): string => (job.repo ? job.repo : ROOT);
export const baseOf = (job: Job): string => job.base_commit || "HEAD";

export function standingRules(): string[] {
  try {
    return readFileSync(join(STATE, "standing.md"), "utf8")
      .split(/\r?\n/)
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice(2).trim());
  } catch {
    return [];
  }
}

export function auditLines(): Obj[] {
  const auditPath = join(STATE, "audit.log");
  return existsSync(auditPath)
    ? readFileSync(auditPath, "utf8")
        .split(/\r?\n/)
        .filter((line) => line.trim())
        .map((line) => obj(JSON.parse(line)))
    : [];
}

export const ensureState = (): void => void mkdirSync(STATE, { recursive: true });
export const isDir = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};
export const within = (parent: string, child: string): boolean =>
  child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
export const strList = (value: unknown): string[] =>
  arr(value).filter((item): item is string => typeof item === "string");
