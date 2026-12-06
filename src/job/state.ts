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

/** Whether the current call comes from a person at the board. Set only around a board action. */
let human = false;
export const isHuman = (): boolean => human;
export function asHuman<T>(fn: () => T): T {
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

export function readJob(p: string): Job {
  let v: unknown;
  try {
    v = JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return die(`${p} is not valid JSON`);
  }
  need(isObj(v), `${p} must hold an object`);
  // eslint-disable-next-line typescript/no-unsafe-type-assertion
  return v as Job; // job.json is written only by this module; the fields are checked where they are used
}

export function loadJob(jid: string): Job {
  const p = join(jobdir(jid), "job.json");
  if (!existsSync(p)) {
    die(`no job ${jid}`);
  }
  return readJob(p);
}

export function saveJob(job: Job): void {
  const d = jobdir(job.id);
  const tmp = join(d, `.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
  writeFileSync(tmp, pyDumps(job, { indent: 2 }));
  renameSync(tmp, join(d, "job.json"));
}

export function allJobs(): Job[] {
  if (!existsSync(JOBS)) {
    return [];
  }
  const jobs: Job[] = [];
  for (const name of readdirSync(JOBS).sort()) {
    const p = join(JOBS, name, "job.json");
    if (!existsSync(p)) {
      continue;
    }
    try {
      const v: unknown = JSON.parse(readFileSync(p, "utf8"));
      if (!isObj(v)) {
        console.error(`skipped ${p}: not a job object`);
        continue;
      }
      // eslint-disable-next-line typescript/no-unsafe-type-assertion
      jobs.push(v as Job);
    } catch {
      console.error(`skipped ${p}: not valid JSON`);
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
    const m = /^([A-Z][A-Z0-9_ -]*):\s*(.*)/.exec(line);
    if (!m) {
      break;
    }
    out[(m[1] ?? "").trim()] = (m[2] ?? "").trim();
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
export function firstErrors(out: string, keep = 4): string[] {
  const lines = out
    .split(/\r?\n/)
    .map((l) => l.trim().slice(0, 200))
    .filter(Boolean);
  const hits = lines.filter((l) => /error|fail|assert|exception|traceback|refused/i.test(l));
  return (hits.length ? hits : lines.slice(-keep)).slice(0, keep);
}

/** Append what failed to the job's lessons.md, so the next build round does not repeat it. */
export function addLesson(jid: string, title: string, items: string[]): void {
  const p = join(jobdir(jid), LESSONS_FILE);
  const head = existsSync(p)
    ? ""
    : "# Lessons from earlier rounds\n\nWhat failed before, newest last. Read it before you build.\n";
  const body =
    items
      .filter((i) => i.trim())
      .map((i) => `- ${i}`)
      .join("\n") || "- (no detail)";
  appendFileSync(p, `${head}\n## ${title}\n\n${body}\n`);
}

/** Python fnmatch.fnmatchcase: `*` crosses slashes. */
function fnmatch(name: string, pat: string): boolean {
  let re = "";
  for (let i = 0; i < pat.length; i++) {
    const c = pat[i] ?? "";
    if (c === "*") {
      re += ".*";
    } else if (c === "?") {
      re += ".";
    } else if (c === "[") {
      let j = i + 1;
      if (pat[j] === "!") {
        j++;
      }
      if (pat[j] === "]") {
        j++;
      }
      while (j < pat.length && pat[j] !== "]") {
        j++;
      }
      if (j >= pat.length) {
        re += "\\[";
      } else {
        let stuff = pat.slice(i + 1, j).replaceAll("\\", "\\\\");
        stuff = stuff.startsWith("!")
          ? `^${stuff.slice(1)}`
          : stuff.startsWith("^")
            ? `\\${stuff}`
            : stuff;
        re += `[${stuff}]`;
        i = j;
      }
    } else {
      re += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^(?:${re})$`, "s").test(name);
}

export function pathMatches(file: string, pats: string[]): boolean {
  const f = file.toLowerCase();
  return pats
    .map((p) => p.toLowerCase())
    .some((p) => fnmatch(f, p) || fnmatch(f, p.startsWith("**/") ? p.slice(3) : p));
}

/** Python Path(f).suffix. */
export const suffix = (f: string): string => {
  const n = basename(f);
  const i = n.lastIndexOf(".");
  return i <= 0 || i === n.length - 1 ? "" : n.slice(i);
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
  const sufs = new Set(files.map((f) => suffix(f).toLowerCase()));
  const names = new Set(files.map((f) => basename(f)));
  return STACK_RULES.filter(
    ([, ss, ns]) => [...sufs].some((s) => ss.has(s)) || [...names].some((n) => ns.has(n)),
  ).map(([s]) => s);
}

/** Which stack skill each kind of file in the diff calls for, e.g. *.ts -> typescript-strict-style. */
export function stackMap(files: string[], off: Set<string>): string {
  const out = new Map<string, string[]>();
  for (const f of files) {
    const name = basename(f);
    const suf = suffix(f).toLowerCase();
    for (const [skill, sufs, ns] of STACK_RULES) {
      const key = ns.has(name) ? name : sufs.has(suf) ? `*${suf}` : null;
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
    .filter(([, v]) => v.length)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k} -> ${v.join(", ")}`)
    .join("; ");
}

export const repoOf = (job: Job): string => (job.repo ? job.repo : ROOT);
export const baseOf = (job: Job): string => job.base_commit || "HEAD";

export function standingRules(): string[] {
  try {
    return readFileSync(join(STATE, "standing.md"), "utf8")
      .split(/\r?\n/)
      .filter((l) => l.startsWith("- "))
      .map((l) => l.slice(2).trim());
  } catch {
    return [];
  }
}

export function auditLines(): Obj[] {
  const p = join(STATE, "audit.log");
  return existsSync(p)
    ? readFileSync(p, "utf8")
        .split(/\r?\n/)
        .filter((l) => l.trim())
        .map((l) => obj(JSON.parse(l)))
    : [];
}

export const ensureState = (): void => void mkdirSync(STATE, { recursive: true });
export const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};
export const within = (parent: string, child: string): boolean =>
  child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
export const strList = (v: unknown): string[] =>
  arr(v).filter((x): x is string => typeof x === "string");
