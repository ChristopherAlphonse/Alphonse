import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { EXIT, Refused, die, need } from "../lib/errors.ts";
import { locked } from "../lib/lock.ts";
import { cleanCommitMessage, hookDepsMissing, installHookDeps } from "./commit-prep.ts";
import { registerOwner } from "./owners.ts";
import { pipeline } from "./pipeline.ts";
import {
  QUICK,
  compOf,
  enforce,
  hintFor,
  integrityProblems,
  justify,
  justifyReview,
  postState,
  specForward,
  transitions,
  waitingOnHuman,
  workflowOf,
} from "./logic.ts";
import {
  archiveJob,
  branchHasCommit,
  branchLanded,
  buildFiles,
  detectStackFiles,
  dropMergedBranch,
  fingerprint,
  git,
  makeWorktree,
  missingTicketBranch,
  protectedHits,
  releaseHooks,
  releaseWorktree,
  resolveRepo,
  resolveReview,
  reviewFiles,
  worktreeDirs,
} from "./repo.ts";
import {
  BASE_REVIEWERS,
  CHAT_HASH_FILE,
  CHECKS_FILE,
  EXTRA_REVIEWERS,
  type Job,
  POST_REQUEST_FILE,
  ROOT,
  SKILL_DIR,
  SPEC_FILE,
  STATE,
  TERMINAL,
  allJobs,
  audit,
  auditLines,
  baseOf,
  config,
  fileSha,
  isHuman,
  jobdir,
  kv,
  loadJob,
  now,
  saveJob,
  standingRules,
} from "./state.ts";

const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60_000;
const WATCHER_TIMEOUT_MS = 20_000;
const WAIT_POLL_MS = 2000;
const MAX_WAIT_SECONDS = 3600;
const REVIEW_OPTS = ["--review", "BASE", "HEAD"].length;
const AUDIT_TEXT_CHARS = 200;
const ACTIVITY_KEPT = 30;
const BRIEF_CHARS = 1000;
const BRIEF_AUDIT_CHARS = 100;
const EDIT_AUDIT_CHARS = 60;
const STANDING_RULE_CHARS = 300;
const RESET_ERROR_CHARS = 300;
const COMMIT_ERROR_CHARS = 600;
const FIRST_PRINTABLE = 0x20;
const ASCII_DEL = 0x7f;
const HEX = 16;
const BASE36 = 36;
const OWNER_ONLY = 0o600;
// Tried last to first: a forward move wins, needs-human is the last resort.
const AUTO_LAST = ["build", "rejected", "needs-human"];

export const serialized = <Result>(fn: () => Result): Result => locked(STATE, fn);
const humanOnly = (): void => need(isHuman(), "this is a human action, use the board");

/** True only when ALPHONSE_CHAT_KEY, which the board hands to its own chat turns, hashes to the file the board wrote. */
export function fromChatBar(): boolean {
  let want: string;
  try {
    want = readFileSync(join(STATE, CHAT_HASH_FILE), "utf8").trim();
  } catch {
    return false;
  }
  const got = createHash("sha256")
    .update(process.env["ALPHONSE_CHAT_KEY"] ?? "")
    .digest("hex");
  return (
    Boolean(want) &&
    want.length === got.length &&
    timingSafeEqual(Buffer.from(got), Buffer.from(want))
  );
}

export function ensureWatcher(): string | null {
  if (process.env["ALPHONSE_NO_WATCH"] === "1" || config()["auto_watch"] === false) {
    return null;
  }
  registerOwner(ROOT);
  const res = Bun.spawnSync([process.execPath, join(SKILL_DIR, "bin", "board.ts"), "ensure"], {
    cwd: ROOT,
    env: { ...process.env, ALPHONSE_ROOT: ROOT },
    timeout: WATCHER_TIMEOUT_MS,
  });
  const err = res.stderr.toString().trimEnd();
  if (err) {
    console.error(err);
  }
  return res.stdout.toString().trim() || null;
}

function stopHint(): string {
  const script = join(SKILL_DIR, "bin", "alphonse-stop");
  const found = Bun.which("alphonse-stop");
  let same = false;
  try {
    same =
      Boolean(found) &&
      Bun.spawnSync(["realpath", found ?? ""])
        .stdout.toString()
        .trim() === Bun.spawnSync(["realpath", script]).stdout.toString().trim();
  } catch {
    same = false;
  }
  return same ? "alphonse-stop" : script;
}

export function announceBoard(): void {
  const url = ensureWatcher();
  if (url) {
    console.error(`board: ${url}`);
    console.error(`stop it: ${stopHint()}`);
  }
}

const CREATE_USAGE =
  "usage: create <id> <title> [--repo DIR] [--quick | --full | --review BASE HEAD | --investigate | --prove]";

type CreateKind =
  | { kind: "build"; route: "quick" | "lean" | "full" }
  | { kind: "prove" }
  | { kind: "investigate" }
  | { kind: "review"; base: string; head: string };

interface CreateArgs {
  repo: string | null;
  plan: CreateKind;
}

function firstStage(order: string[] | undefined, fallback: string): string {
  const [first = fallback] = order ?? [];
  return first;
}

function parseCreateArgs(given: string[]): CreateArgs {
  let opts = [...given];
  let repo: string | null = null;
  const lastOpt = opts.at(-1);
  const route = lastOpt === "--quick" ? "quick" : lastOpt === "--full" ? "full" : null;
  opts = route ? opts.slice(0, -1) : opts;
  const onlyOpt = opts.length === 1 ? opts.join() : undefined;
  const [flag, repoDir, ...afterRepo] = opts;
  if (flag === "--repo") {
    need(repoDir !== undefined, CREATE_USAGE);
    repo = resolveRepo(repoDir);
    opts = afterRepo;
  }
  if (!opts.length) {
    return { repo, plan: { kind: "build", route: route ?? "lean" } };
  }
  need(!route, "--quick and --full are for a build job, not a review or prove job");
  if (onlyOpt === "--investigate") {
    return { repo, plan: { kind: "investigate" } };
  }
  if (onlyOpt === "--prove") {
    return { repo, plan: { kind: "prove" } };
  }
  const [reviewFlag, base = "", head = ""] = opts;
  need(opts.length === REVIEW_OPTS && reviewFlag === "--review", CREATE_USAGE);
  return { repo, plan: { kind: "review", base, head } };
}

function newJob(jid: string, title: string, repo: string | null, prove: boolean): Job {
  return {
    id: jid,
    title,
    stage: firstStage(pipeline(ROOT)[prove ? "prove" : "build"]?.order, "shape"),
    round: 0,
    round_limit: config().max_rounds,
    reviewers: [...BASE_REVIEWERS],
    polished: false,
    approvals: {},
    progress: [0, 0],
    stack: [],
    branch: null,
    worktree: null,
    commit: null,
    tip: null,
    started: now(),
    ended: null,
    note: "",
    repo,
  };
}

function attachReview(job: Job, review: NonNullable<Job["review"]>, dir: string): void {
  job.stage = firstStage(pipeline(ROOT)["review"]?.order, "scope");
  job.round = 1;
  job.review = review;
  try {
    job.stack = detectStackFiles(reviewFiles(job));
    if (review.mode !== "investigate") {
      makeWorktree(job);
    }
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

function reviewOf(plan: CreateKind, repo: string | null): Job["review"] | null {
  if (plan.kind === "investigate") {
    return { mode: "investigate", base_ref: "", head_ref: "", base: "", head: "" };
  }
  return plan.kind === "review" ? resolveReview(plan.base, plan.head, repo ?? ROOT) : null;
}

function auditCreate(plan: CreateKind, job: Job): void {
  const review = job.review;
  if (plan.kind === "prove") {
    audit("create-prove", job.id, job.title);
  } else if (plan.kind === "investigate") {
    audit("create-review", job.id, "investigation");
  } else if (review) {
    audit("create-review", job.id, `${review.base_ref}..${review.head_ref}`);
  } else {
    audit("create", job.id, job.title);
  }
}

export function cmdCreate(jid: string, title: string, ...given: string[]): void {
  serialized(() => {
    const { repo, plan } = parseCreateArgs(given);
    const review = reviewOf(plan, repo);
    const dir = jobdir(jid);
    need(!existsSync(dir), `${jid} exists`);
    mkdirSync(dir, { recursive: true });
    const job = newJob(jid, title, repo, plan.kind === "prove");
    if (plan.kind === "prove") {
      job.prove = true;
    } else if (plan.kind === "build" && plan.route === "quick") {
      job.route = "quick";
      job.stage = firstStage(QUICK, "spec");
    } else if (plan.kind === "build" && plan.route === "lean") {
      // shape and spec overlap, so a build starts at spec with the shape decisions at the top; --full keeps shape.
      job.route = "lean";
      job.stage = firstStage(compOf(job).order, "spec");
    }
    if (review) {
      attachReview(job, review, dir);
    }
    saveJob(job);
    auditCreate(plan, job);
    audit("start", jid, job.stage);
    console.log(jid);
    const missing = plan.kind === "build" ? missingTicketBranch(jid, repo ?? ROOT) : null;
    if (missing) {
      console.error(`before you approve the spec, create the branch: git branch ${missing}`);
    }
    announceBoard();
  });
}

export function cmdStack(jid: string): void {
  serialized(() => {
    const job = loadJob(jid);
    job.stack = detectStackFiles(job.review ? reviewFiles(job) : buildFiles(job));
    saveJob(job);
    console.log(job.stack.join(","));
  });
}

function applyMove(jid: string, to: string): void {
  const job = loadJob(jid);
  enforce(job);
  const cur = job.stage;
  need(!TERMINAL.has(cur) && cur !== "needs-human", `${jid} is ${cur}, only the user can move it`);
  need(transitions(job)[cur]?.has(to), `${cur} -> ${to} is not a legal move`);
  const real = workflowOf(job) === "build" ? justify(job, cur, to) : justifyReview(job, cur, to);
  if (real === "needs-human") {
    job.parked_from = cur;
  }
  job.stage = real;
  if (cur === "build" && job.worktree) {
    job.stack = detectStackFiles(buildFiles(job));
  }
  if (TERMINAL.has(real)) {
    job.ended = now();
  }
  saveJob(job);
  audit("advance", jid, `${cur} -> ${real}`);
  if (TERMINAL.has(real)) {
    releaseWorktree(job);
    saveJob(job);
  }
  console.log(`${jid}: ${cur} -> ${real}${real !== to ? " (round limit hit)" : ""}`);
  if (waitingOnHuman(job)) {
    announceBoard();
  }
}

const autoRank = (to: string): number => AUTO_LAST.indexOf(to) + 1;

function autoMove(jid: string): void {
  const cur = loadJob(jid).stage;
  const legal = [...(transitions(loadJob(jid))[cur] ?? [])].sort(
    (left, right) => autoRank(left) - autoRank(right),
  );
  let first: Refused | null = null;
  for (const to of legal) {
    try {
      applyMove(jid, to);
      return;
    } catch (err) {
      if (!(err instanceof Refused)) {
        throw err;
      }
      first ??= err;
    }
  }
  die(first?.message ?? `${cur} has no legal move`);
}

export function cmdAdvance(jid: string, to: string): void {
  serialized(() => {
    if (to === "auto") {
      autoMove(jid);
      return;
    }
    applyMove(jid, to);
  });
}

export function cmdRoute(jid: string, extras: string): void {
  serialized(() => {
    const job = loadJob(jid);
    const names = extras.split(",").filter(Boolean);
    const bad = names.filter((name) => !EXTRA_REVIEWERS.has(name));
    need(
      !bad.length,
      `unknown reviewers [${bad
        .sort()
        .map((name) => `'${name}'`)
        .join(", ")}]`,
    );
    job.reviewers = [...BASE_REVIEWERS, ...names.sort()];
    saveJob(job);
    audit("route", jid, job.reviewers.join(","));
    console.log(job.reviewers.join(","));
  });
}

export function cmdProgress(jid: string, done: string, total: string): void {
  serialized(() => {
    need(/^\d+$/.test(done) && /^\d+$/.test(total), "progress takes two whole numbers");
    const job = loadJob(jid);
    job.progress = [Number(done), Number(total)];
    saveJob(job);
    audit("progress", jid, `${done}/${total}`);
  });
}

export function cmdNote(jid: string, text: string): void {
  serialized(() => {
    need(text.trim(), "note text is empty");
    const job = loadJob(jid);
    job.activity = [
      ...(job.activity ?? []),
      { ts: now(), text: text.trim().slice(0, AUDIT_TEXT_CHARS) },
    ].slice(-ACTIVITY_KEPT);
    saveJob(job);
    audit("note", jid, text.trim().slice(0, AUDIT_TEXT_CHARS));
  });
}

export function cmdBrief(jid: string, stage: string, text: string): void {
  serialized(() => {
    const job = loadJob(jid);
    need(stage in transitions(job), `no stage ${pyRepr(stage)}`);
    const briefs = (job.briefs ??= {});
    const brief = text.trim().slice(0, BRIEF_CHARS);
    if (brief) {
      briefs[stage] = brief;
    } else {
      delete briefs[stage];
    }
    saveJob(job);
    audit("brief", jid, `${stage}: ${brief.slice(0, BRIEF_AUDIT_CHARS)}`);
  });
}

export function pyRepr(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "\\") {
      out += "\\\\";
    } else if (ch === quote) {
      out += `\\${quote}`;
    } else if (ch === "\n") {
      out += "\\n";
    } else if (ch === "\r") {
      out += "\\r";
    } else if (ch === "\t") {
      out += "\\t";
    } else if (code < FIRST_PRINTABLE || code === ASCII_DEL) {
      out += `\\x${code.toString(HEX).padStart(2, "0")}`;
    } else {
      out += ch;
    }
  }
  return `${quote}${out}${quote}`;
}

const GUARDED_LINE = /^[A-Z]{3,}:.*$/gm;
/** Whether `new` may replace `old`. Lines such as STATUS: READY steer the stage machine, so they may not change. */
export const editAllowed = (oldText: string, newText: string): boolean =>
  JSON.stringify(oldText.match(GUARDED_LINE) ?? []) ===
  JSON.stringify(newText.match(GUARDED_LINE) ?? []);

export function cmdEdit(jid: string, name: string, oldText: string, newText: string): void {
  serialized(() => {
    need(fromChatBar(), "edit is only available from the board's chat bar");
    need(oldText && oldText !== newText, "edit needs the exact old text, and a different new text");
    const job = loadJob(jid);
    const dir = resolve(jobdir(jid));
    const path = resolve(dir, name);
    need(
      path.startsWith(`${dir}/`) && path.endsWith(".md") && existsSync(path),
      `no job file ${pyRepr(name)}`,
    );
    const text = readFileSync(path, "utf8");
    const count = text.split(oldText).length - 1;
    need(count === 1, `old text must appear exactly once in ${name}, found ${count}`);
    const out = text.split(oldText).join(newText);
    need(editAllowed(text, out), "that edit changes a STATUS:-style line, which steers the stages");
    const tmp = join(
      resolve(path, ".."),
      `.edit-${process.pid}-${Math.random().toString(BASE36).slice(2)}`,
    );
    writeFileSync(tmp, out);
    renameSync(tmp, path);
    audit(
      "edit",
      jid,
      `${name}: ${pyRepr(oldText.slice(0, EDIT_AUDIT_CHARS))} -> ${pyRepr(newText.slice(0, EDIT_AUDIT_CHARS))}`,
    );
    if (name === SPEC_FILE && job.approvals.spec) {
      job.approvals.spec_sha = fileSha(path);
      saveJob(job);
    }
  });
}

export function cmdStanding(...args: string[]): void {
  serialized(() => {
    const rules = standingRules();
    if (!args.length) {
      console.log(
        rules.map((rule, idx) => `${idx + 1}. ${rule}`).join("\n") || "no standing rules",
      );
      return;
    }
    need(fromChatBar(), "standing rules change only from the board's chat bar");
    const [op, ...rest] = args;
    let text = rest.join(" ").split(/\s+/).filter(Boolean).join(" ").slice(0, STANDING_RULE_CHARS);
    if (op === "add" && text) {
      rules.push(text);
    } else if (
      op === "rm" &&
      /^\d+$/.test(text) &&
      Number(text) >= 1 &&
      Number(text) <= rules.length
    ) {
      const [removed = ""] = rules.splice(Number(text) - 1, 1);
      text = removed;
    } else {
      die("usage: standing | standing add <text> | standing rm <number>");
    }
    mkdirSync(STATE, { recursive: true });
    writeFileSync(join(STATE, "standing.md"), rules.map((rule) => `- ${rule}\n`).join(""));
    audit(`standing-${op}`, "", text.slice(0, AUDIT_TEXT_CHARS));
    console.log(`standing rules now: ${rules.length}`);
  });
}

export const ACT_MINUTES = 30;
const ACT_FILE = join(STATE, "act-until");

export function actUntil(): string {
  try {
    const until = readFileSync(ACT_FILE, "utf8").trim();
    return until > now() ? until : "";
  } catch {
    return "";
  }
}

export function cmdAct(state: string): void {
  need(state === "on" || state === "off", "usage: act on|off");
  need(fromChatBar() || isHuman(), "act changes only from the board's chat bar or the board");
  if (state === "on") {
    const until = new Date(Date.now() + ACT_MINUTES * MS_PER_MINUTE)
      .toISOString()
      .replace(/\.\d{3}Z$/, "Z");
    mkdirSync(STATE, { recursive: true });
    writeFileSync(ACT_FILE, `${until}\n`, { mode: OWNER_ONLY });
  } else {
    rmSync(ACT_FILE, { force: true });
  }
  audit(`act-${state}`, "", actUntil());
  console.log(state === "on" ? `act mode on until ${actUntil()}` : "act mode off");
}

export function cmdApprove(jid: string, what: string): void {
  serialized(() => {
    humanOnly();
    need(what === "spec", "only the spec is approved here, commits go through `commit`");
    const job = loadJob(jid);
    enforce(job);
    const cur = job.stage;
    need(cur === "spec", `${jid} is at ${cur}`);
    need(existsSync(join(jobdir(jid), SPEC_FILE)), "spec.md missing");
    const to = specForward(job);
    // Record approval, then complete the spec -> build transition atomically so a recorded approval can never be left sitting at spec.
    job.approvals.spec = now();
    job.approvals.spec_sha = fileSha(join(jobdir(jid), SPEC_FILE));
    const real = workflowOf(job) === "build" ? justify(job, cur, to) : justifyReview(job, cur, to);
    job.stage = real;
    saveJob(job);
    audit("approve", jid, "spec");
    audit("advance", jid, `${cur} -> ${real}`);
    console.log(`${jid}: ${cur} -> ${real}`);
    announceBoard();
  });
}

export function cmdCommit(jid: string): void {
  serialized(() => {
    humanOnly();
    const job = loadJob(jid);
    enforce(job);
    const dir = jobdir(jid);
    need(job.stage === "ship", `${jid} is at ${job.stage}`);
    need(!job.commit, "already committed");
    need(!branchHasCommit(job), "the branch already holds a commit");
    need(existsSync(join(dir, "pr-body.md")), "pr-body.md missing");
    const msg = join(dir, "commit.md");
    need(existsSync(msg), "commit.md missing or empty");
    const message = cleanCommitMessage(readFileSync(msg, "utf8"));
    need(message.trim(), "commit.md missing or empty");
    writeFileSync(msg, message);
    const cwd = job.worktree;
    need(cwd, "no worktree");
    if (hookDepsMissing(cwd)) {
      const failed = installHookDeps(cwd);
      need(!failed, `the commit hook needs node_modules and bun install failed: ${failed}`);
    }
    const checks = kv(join(dir, `round-${job.round}`, CHECKS_FILE));
    need(checks["GATE"] === "PASS", "no passing gate in this round");
    need(
      checks["TREE"] === fingerprint(cwd),
      "working tree changed since the gate passed, rerun the gate",
    );
    const hits = protectedHits(cwd, baseOf(job));
    need(!hits.length, `protected paths touched: ${hits.join(", ")}`);
    need(git(["add", "-A"], cwd).code === EXIT.ok, "git add failed");
    const res = git(["commit", "-F", msg], cwd);
    need(
      res.code === EXIT.ok,
      `git commit refused: ${(res.stdout + res.stderr).trim().slice(-COMMIT_ERROR_CHARS)}`,
    );
    job.commit = job.tip = git(["rev-parse", "HEAD"], cwd).stdout.trim();
    saveJob(job);
    audit("commit", jid, job.commit);
    console.log(job.commit);
  });
}

export function cmdReviewBranch(jid: string): void {
  serialized(() => {
    humanOnly();
    const job = loadJob(jid);
    need(
      workflowOf(job) === "build" && job.stage === "ready",
      `${jid} is not a finished build job`,
    );
    need(!job.review_job, `${jid} already has a review job: ${job.review_job}`);
    const base = job.base_commit;
    const tip = job.tip || job.commit;
    need(base && tip && base !== tip, `${jid} has no commit to review`);
    let rid = `${jid}-review`;
    for (let num = 2; existsSync(jobdir(rid)); num++) {
      rid = `${jid}-review-${num}`;
    }
    cmdCreate(
      rid,
      `Review: ${job.title}`,
      ...(job.repo ? ["--repo", job.repo] : []),
      "--review",
      base,
      tip,
    );
    const again = loadJob(jid);
    again.review_job = rid;
    saveJob(again);
    audit("review-branch", jid, rid);
  });
}

export function cmdPostComments(jid: string): void {
  serialized(() => {
    humanOnly();
    const job = loadJob(jid);
    need(postState(job) === "ready", `${jid} has no unposted comments.md to post`);
    writeFileSync(join(jobdir(jid), POST_REQUEST_FILE), `${now()}\n`);
    audit("post-comments", jid, "requested");
  });
}

export function cmdClose(jid: string): void {
  serialized(() => {
    const job = loadJob(jid);
    need(job.stage === "ship", `${jid} is at ${job.stage}, only a job at ship can be closed`);
    need(existsSync(join(jobdir(jid), "pr-body.md")), "pr-body.md missing");
    need(
      kv(join(jobdir(jid), `round-${job.round}`, CHECKS_FILE))["GATE"] === "PASS",
      "no passing gate in this round",
    );
    const wt = job.worktree;
    need(wt && existsSync(wt), "no worktree to close");
    need(
      !git(["status", "--porcelain"], wt).stdout.trim(),
      "uncommitted files in the worktree: commit or discard them first",
    );
    const head = git(["rev-parse", "HEAD"], wt).stdout.trim();
    need(head !== baseOf(job), "nothing is committed on the job branch yet");
    job.commit = job.tip = job.commit || head;
    job.stage = "ready";
    job.ended = now();
    saveJob(job);
    audit("close", jid, `${job.commit} committed on the branch`);
    releaseWorktree(job);
    saveJob(job);
    dropMergedBranch(job);
    console.log(`${jid}: ship -> ready`);
  });
}

export function cmdPrune(): void {
  serialized(() => {
    for (const job of allJobs()) {
      if (!TERMINAL.has(job.stage)) {
        continue;
      }
      if (job.worktree) {
        releaseWorktree(job);
        saveJob(job);
      }
      if (!job.worktree) {
        const landed = job.stage === "ready" && job.branch && branchLanded(job);
        dropMergedBranch(job);
        if (landed) {
          archiveJob(job);
        }
      }
    }
    for (const repo of new Set(allJobs().map((other) => other.repo ?? ROOT))) {
      git(["worktree", "prune"], repo);
    }
    const real = (path: string) =>
      Bun.spawnSync(["realpath", path]).stdout.toString().trim() || path;
    const owners = new Map(
      allJobs()
        .filter((other) => other.worktree)
        .map((other) => [real(other.worktree ?? ""), other]),
    );
    for (const wt of worktreeDirs()) {
      const job = owners.get(real(wt));
      if (!job) {
        console.error(
          `kept ${wt}: no job owns it. Remove it yourself with \`git worktree remove ${wt}\``,
        );
      } else if (!TERMINAL.has(job.stage)) {
        console.error(`kept ${wt}: job ${job.id} is still at ${job.stage}`);
      }
    }
  });
}

export function cmdRetire(jid: string): void {
  serialized(() => {
    const job = loadJob(jid);
    const cur = job.stage;
    need(!TERMINAL.has(cur), `${jid} is already ${cur}`);
    job.stage = "rejected";
    job.ended = now();
    saveJob(job);
    audit("retire", jid, `${cur} -> rejected`);
    releaseWorktree(job);
    saveJob(job);
    console.log(`${jid}: ${cur} -> rejected`);
  });
}

function resumeStage(job: Job): string {
  const parked = job.parked_from || "";
  if (parked in compOf(job).custom) {
    return parked;
  }
  if (job.review) {
    return parked || "scope";
  }
  return job.prove ? parked || "prove" : "build";
}

export function cmdUnblock(jid: string): void {
  serialized(() => {
    humanOnly();
    const job = loadJob(jid);
    need(job.stage === "needs-human", `${jid} is at ${job.stage}`);
    const review = job.review;
    job.stage = resumeStage(job);
    job.polished = false;
    job.round_limit = job.round + config().max_rounds;
    job.note = "";
    if (job.worktree) {
      if (review) {
        const res = git(["reset", "--hard", review.head], job.worktree);
        need(
          res.code === EXIT.ok,
          `could not restore the reviewed commit: ${res.stderr.trim().slice(-RESET_ERROR_CHARS)}`,
        );
      }
      releaseHooks(job);
      job.tip = git(["rev-parse", "HEAD"], job.worktree).stdout.trim();
    }
    saveJob(job);
    audit("unblock", jid, `-> ${job.stage}; round limit ${job.round_limit}`);
  });
}

const POST_HINT =
  "the user clicked Post comments: read comments.md and the MR's existing discussions, post comments.md once as one review through the forge MCP tool (skip anything already posted), then write posted.md with a link to each posted note. Never run it twice. Not a stage, so the TICK loop skips it";

export function cmdQueue(): void {
  const cap = config().concurrency;
  let running = 0;
  const lines = auditLines();
  for (let job of allJobs()) {
    if (
      !TERMINAL.has(job.stage) &&
      job.stage !== "needs-human" &&
      integrityProblems(job, lines).length
    ) {
      try {
        serialized(() => enforce(loadJob(job.id)));
      } catch (err) {
        if (!(err instanceof Refused)) {
          throw err;
        }
        job = loadJob(job.id);
      }
    }
    const stage = job.stage;
    let action: string;
    if (postState(job) === "requested") {
      action = "post";
    } else if (TERMINAL.has(stage)) {
      action = "done";
    } else if (waitingOnHuman(job)) {
      action = "hold";
    } else if (running < cap) {
      action = "run";
      running++;
    } else {
      action = "wait";
    }
    console.log(`${action}\t${job.id}\t${stage}\t${action === "post" ? POST_HINT : hintFor(job)}`);
  }
}

export function cmdWait(seconds: string): void {
  need(
    /^\d+$/.test(seconds) && Number(seconds) > 0 && Number(seconds) <= MAX_WAIT_SECONDS,
    `wait takes a number of seconds, 1 to ${MAX_WAIT_SECONDS}`,
  );
  const held = allJobs()
    .filter(waitingOnHuman)
    .map((job) => job.id)
    .sort();
  if (!held.length) {
    console.log("nothing waits on you. Run `JOB queue`.");
    return;
  }
  const deadline = Date.now() + Number(seconds) * MS_PER_SECOND;
  while (Date.now() < deadline) {
    Bun.sleepSync(Math.min(WAIT_POLL_MS, Math.max(0, deadline - Date.now())));
    const freed = held.filter((id) => !waitingOnHuman(loadJob(id)));
    if (freed.length) {
      console.log(
        `RESUME: ${freed.join(", ")} no longer wait on the user. Run \`JOB queue\` and continue.`,
      );
      return;
    }
  }
  console.log(
    `STILL WAITING on ${held.join(", ")}. End your turn; the user's click or TICK loop resumes the job.`,
  );
}
