import { closeSync, existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { appendToFile, openPlain } from "../../lib/plain-file.ts";
import type { BoardStart } from "./lifecycle.ts";
import { join, sep } from "node:path";
import { allJobs, audit, now, ROOT, SKILL_DIR, STATE } from "../../job/state.ts";
import { EXIT } from "../../lib/errors.ts";
import { formatJson } from "../../lib/json.ts";
import { hostGitArgs, hostGitEnv } from "../../lib/host-git.ts";
import { flock } from "../../lib/lock.ts";
import { STAGE_VARIABLE } from "../../lib/stage-env.ts";
import { type Obj, arr, obj, parseObj, strs, txt } from "../../lib/value.ts";

const GIT_TEXT_TIMEOUT_MS = 10_000;
const GIT_REV_TIMEOUT_MS = 5000;
const TICK_TIMEOUT_MS = 120_000;
const TICK_CHECK_TIMEOUT_MS = 30_000;
const SYNC_LOG_LINES = 10;
const OUTPUT_TAIL_CHARS = 2000;
const RETIRE_DELAY_MS = 3000;
const MS_PER_SECOND = 1000;
const SECONDS_PER_DAY = 86_400;
const WORKTREE_CACHE_MS = 5000;
const WORKTREE_CMD_TIMEOUT_MS = 60_000;
const NO_EXIT_CODE = -1;

const SYNC_LOG = "sync.log";
const WORKTREE_LOG = "worktrees.log";
const STALE_DAYS = 14;
const TICK = join(SKILL_DIR, "bin", "tick.ts");
let syncing = false;
let worktreeCache: { at: number; report: Obj } | null = null;

type Run = { code: number; out: string; err: string };

async function exec(
  argv: string[],
  cwd: string,
  timeoutMs: number,
  env?: Record<string, string | undefined>,
): Promise<Run | null> {
  try {
    const proc = Bun.spawn(argv, {
      cwd,
      env: env ?? process.env,
      stdout: "pipe",
      stderr: "pipe",
      timeout: timeoutMs,
    });
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { code, out, err };
  } catch {
    return null;
  }
}

async function hostGit(args: string[], cwd: string, timeoutMs: number): Promise<Run | null> {
  try {
    const env = hostGitEnv(cwd);
    return await exec(["git", ...hostGitArgs(args, cwd, env)], cwd, timeoutMs, env);
  } catch (error) {
    console.log(`board: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

async function gitText(
  args: string[],
  cwd: string,
  timeoutMs = GIT_TEXT_TIMEOUT_MS,
): Promise<string | null> {
  const result = await hostGit(args, cwd, timeoutMs);
  return result && result.code === EXIT.ok ? result.out.trim() : null;
}

async function skillVersion(): Promise<string> {
  return (
    (await gitText(
      ["-C", join(SKILL_DIR), "rev-parse", "--short", "HEAD"],
      ROOT,
      GIT_REV_TIMEOUT_MS,
    )) || "unknown"
  );
}

async function skillCommit(): Promise<{ commit_subject: string; commit_time: string }> {
  const log = await gitText(
    ["-C", SKILL_DIR, "log", "-1", "--format=%s%x00%cI"],
    ROOT,
    GIT_REV_TIMEOUT_MS,
  );
  const [subject = "", time = ""] = (log ?? "").split("\0");
  return { commit_subject: subject, commit_time: time };
}

const runTick = (arg: string, timeoutMs = TICK_TIMEOUT_MS) =>
  exec([process.execPath, TICK, arg], ROOT, timeoutMs, {
    ...process.env,
    ALPHONSE_ROOT: ROOT,
    [STAGE_VARIABLE]: undefined,
  });

function syncLogTail(count = SYNC_LOG_LINES): Obj[] {
  try {
    const lines = readFileSync(join(STATE, SYNC_LOG), "utf8")
      .split("\n")
      .filter(Boolean)
      .slice(-count);
    return lines.flatMap((line) => {
      try {
        const entry = parseObj(line);
        return entry ? [entry] : [];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

export async function syncStatus(boardStale: boolean): Promise<Obj> {
  const result = await runTick("check", TICK_CHECK_TIMEOUT_MS);
  const log = syncLogTail();
  return {
    policy_current: result?.code === EXIT.ok,
    board_stale: boardStale,
    version: await skillVersion(),
    ...(await skillCommit()),
    last: log.at(-1) ?? null,
    log,
  };
}

export async function runSync(
  boardStale: () => boolean,
  startBoard: () => Promise<BoardStart | null>,
  retire: () => void,
): Promise<Obj> {
  if (syncing) {
    return { ok: false, output: "a sync is already running" };
  }
  syncing = true;
  try {
    const result = await runTick("setup");
    const ok = result?.code === EXIT.ok;
    const code = result ? result.code : NO_EXIT_CODE;
    const output = result ? (result.out + result.err).trim() : "setup did not finish";
    const entry: Obj = {
      ts: now(),
      ok,
      code,
      output: output.slice(-OUTPUT_TAIL_CHARS),
      version: await skillVersion(),
    };
    mkdirSync(STATE, { recursive: true });
    appendToFile(join(STATE, SYNC_LOG), `${formatJson(entry)}\n`);
    audit("sync", "", `${ok ? "ok" : "failed"} exit ${code} at ${txt(entry["version"])}`);
    if (ok && boardStale()) {
      const boardState = join(ROOT, ".planning", "alphonse-board");
      mkdirSync(boardState, { recursive: true });
      const lockPath = join(boardState, "watch.lock");
      const fd = openPlain(lockPath, "replace");
      let started: BoardStart | null;
      try {
        flock(fd, lockPath);
        started = await startBoard();
      } finally {
        closeSync(fd);
      }
      if (started) {
        entry["restart_url"] = `http://${started.url}`;
        setTimeout(retire, RETIRE_DELAY_MS);
      } else {
        entry["ok"] = false;
        entry["output"] = `${txt(entry["output"])}\nthe new board did not start`;
      }
    }
    return entry;
  } finally {
    syncing = false;
  }
}

type Entry = {
  path: string;
  head: string;
  branch: string | null;
  locked: boolean;
  prunable: boolean;
};

async function worktreeEntries(): Promise<Entry[]> {
  const out = (await gitText(["worktree", "list", "--porcelain"], ROOT)) ?? "";
  const entries: Entry[] = [];
  for (const block of out.split("\n\n")) {
    const parsed: Record<string, string | true> = {};
    for (const line of block.split("\n")) {
      const [key = "", ...words] = line.split(" ");
      parsed[key] = words.join(" ") || true;
    }
    if (typeof parsed["worktree"] === "string") {
      const branch =
        typeof parsed["branch"] === "string" ? parsed["branch"].replace(/^refs\/heads\//, "") : "";
      entries.push({
        path: parsed["worktree"],
        head: typeof parsed["HEAD"] === "string" ? parsed["HEAD"] : "",
        branch: branch || null,
        locked: "locked" in parsed,
        prunable: "prunable" in parsed,
      });
    }
  }
  return entries;
}

async function defaultBase(): Promise<string | null> {
  const ref = await gitText(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], ROOT);
  for (const cand of [...(ref ? [ref] : []), "main", "master"]) {
    if (await gitText(["rev-parse", "--verify", "-q", cand], ROOT)) {
      return cand;
    }
  }
  return null;
}

const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

async function inspect(
  entry: Entry,
  base: string | null,
  jobs: Map<string, Obj>,
  mainPath: string,
): Promise<Obj> {
  const rp = real(entry.path);
  const row: Obj & { flags: string[] } = {
    ...entry,
    main: rp === mainPath,
    job: jobs.get(rp) ?? null,
    dirty: 0,
    ahead: 0,
    behind: 0,
    subject: "",
    age_days: null,
    merged: false,
    removable: false,
    flags: [],
  };
  const isMain = row["main"] === true;
  const isUnclaimed = !isMain && !row["job"];
  const isMissing = entry.prunable || !existsSync(entry.path);
  if (isMissing) {
    row.flags.push("missing");
    row["removable"] = isUnclaimed && !entry.locked;
    return row;
  }
  const log = await gitText(["log", "-1", "--format=%ct%x00%s"], entry.path);
  if (log) {
    const [stamp = "0", subject = ""] = log.split("\0");
    row["subject"] = subject;
    row["age_days"] = Math.max(
      0,
      Math.floor((Date.now() / MS_PER_SECOND - Number(stamp)) / SECONDS_PER_DAY),
    );
  }
  const status = await gitText(["status", "--porcelain"], entry.path);
  row["dirty"] = status ? status.split("\n").length : 0;
  if (base && !isMain) {
    const counts = await gitText(
      ["rev-list", "--left-right", "--count", `${base}...HEAD`],
      entry.path,
    );
    if (counts) {
      const [behind = 0, ahead = 0] = counts.split(/\s+/).map(Number);
      row["behind"] = behind;
      row["ahead"] = ahead;
    }
    row["merged"] =
      row["ahead"] === 0 &&
      row["dirty"] === 0 &&
      (await gitText(["rev-parse", "HEAD"], entry.path)) !==
        (await gitText(["rev-parse", base], entry.path));
  }
  row["removable"] = row["merged"] === true && isUnclaimed && !entry.locked;
  if (row["dirty"]) {
    row.flags.push("dirty");
  }
  if (row["merged"]) {
    row.flags.push("merged");
  }
  const isInJobFolder = rp.startsWith(join(ROOT, ".worktrees") + sep);
  if (isUnclaimed && !isInJobFolder) {
    row.flags.push("not a alphonse job");
  }
  const age = row["age_days"];
  const isIdle = typeof age === "number" && age >= STALE_DAYS;
  if (isUnclaimed && isIdle) {
    row.flags.push(`idle ${age}d`);
  }
  return row;
}

export async function worktreeReport(): Promise<Obj> {
  if (worktreeCache && Date.now() - worktreeCache.at < WORKTREE_CACHE_MS) {
    return worktreeCache.report;
  }
  const entries = await worktreeEntries();
  const jobs = new Map(
    allJobs()
      .filter((job) => job.worktree)
      .map((job) => [real(job.worktree ?? ""), { id: job.id, stage: job.stage }]),
  );
  const base = await defaultBase();
  const [mainEntry] = entries;
  const mainPath = mainEntry ? real(mainEntry.path) : "";
  const rows = await Promise.all(entries.map((entry) => inspect(entry, base, jobs, mainPath)));
  const report: Obj = {
    base,
    worktrees: rows,
    attention: rows.filter((row) => strs(row["flags"]).length && !row["main"]).length,
  };
  worktreeCache = { at: Date.now(), report };
  return report;
}

export async function removeWorktree(path: string): Promise<Obj> {
  worktreeCache = null;
  const rows = arr((await worktreeReport())["worktrees"]).map(obj);
  const row = rows.find((candidate) => real(txt(candidate["path"])) === real(path)) ?? null;
  let entry: Obj;
  if (!row || !row["removable"]) {
    entry = {
      ok: false,
      output:
        "refused: that worktree is not one the board may remove (unknown, main, owned by a job, changed, not merged, or locked)",
    };
  } else {
    const missing = strs(row["flags"]).includes("missing");
    const result = await hostGit(
      missing ? ["worktree", "prune"] : ["worktree", "remove", txt(row["path"])],
      ROOT,
      WORKTREE_CMD_TIMEOUT_MS,
    );
    entry = result
      ? { ok: result.code === EXIT.ok, output: (result.out + result.err).trim() || "removed" }
      : { ok: false, output: "git did not finish" };
  }
  Object.assign(entry, { ts: now(), path, branch: row ? row["branch"] : null });
  mkdirSync(STATE, { recursive: true });
  appendToFile(join(STATE, WORKTREE_LOG), `${formatJson(entry)}\n`);
  audit("worktree-remove", "", `${entry["ok"] ? "ok" : "refused"}: ${path}`);
  worktreeCache = null;
  return entry;
}
