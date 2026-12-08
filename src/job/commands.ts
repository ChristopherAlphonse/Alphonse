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

export const serialized = <T>(fn: () => T): T => locked(STATE, fn);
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
  const r = Bun.spawnSync([process.execPath, join(SKILL_DIR, "bin", "board.ts"), "ensure"], {
    cwd: ROOT,
    env: { ...process.env, ALPHONSE_ROOT: ROOT },
    timeout: 20_000,
  });
  const err = r.stderr.toString().trimEnd();
  if (err) {
    console.error(err);
  }
  return r.stdout.toString().trim() || null;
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

export function cmdCreate(jid: string, title: string, ...given: string[]): void {
  serialized(() => {
    const usage =
      "usage: create <id> <title> [--repo DIR] [--quick | --full | --review BASE HEAD | --investigate | --prove]";
    let opts = [...given];
    let repo: string | null = null;
    const quick = opts.at(-1) === "--quick";
    const full = opts.at(-1) === "--full";
    opts = quick || full ? opts.slice(0, -1) : opts;
    const investigate = opts.length === 1 && opts[0] === "--investigate";
    const prove = opts.length === 1 && opts[0] === "--prove";
    if (opts[0] === "--repo") {
      need(opts.length >= 2, usage);
      repo = resolveRepo(opts[1] ?? "");
      opts = opts.slice(2);
    }
    need(
      investigate ||
        prove ||
        ((opts.length === 0 || opts.length === 3) && (!opts.length || opts[0] === "--review")),
      usage,
    );
    need(
      !(quick || full) || !opts.length,
      "--quick and --full are for a build job, not a review or prove job",
    );
    const review: Job["review"] | null = investigate
      ? { mode: "investigate", base_ref: "", head_ref: "", base: "", head: "" }
      : prove || !opts.length
        ? null
        : resolveReview(opts[1] ?? "", opts[2] ?? "", repo ?? ROOT);
    const d = jobdir(jid);
    need(!existsSync(d), `${jid} exists`);
    mkdirSync(d, { recursive: true });
    const job: Job = {
      id: jid,
      title,
      stage: pipeline(ROOT)[prove ? "prove" : "build"]?.order[0] ?? "shape",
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
    if (prove) {
      job.prove = true;
    }
    if (quick) {
      job.route = "quick";
      job.stage = QUICK[0] ?? "spec";
    } else if (!(full || prove || review)) {
      // shape and spec overlap, so a build starts at spec with the shape decisions at the top; --full keeps shape.
      job.route = "lean";
      job.stage = compOf(job).order[0] ?? "spec";
    }
    if (review) {
      job.stage = pipeline(ROOT)["review"]?.order[0] ?? "scope";
      job.round = 1;
      job.review = review;
      try {
        job.stack = detectStackFiles(reviewFiles(job));
        if (!investigate) {
          makeWorktree(job);
        }
      } catch (e) {
        rmSync(d, { recursive: true, force: true });
        throw e;
      }
    }
    saveJob(job);
    audit(
      review ? "create-review" : prove ? "create-prove" : "create",
      jid,
      investigate ? "investigation" : review ? `${review.base_ref}..${review.head_ref}` : title,
    );
    audit("start", jid, job.stage);
    console.log(jid);
    const missing = review || prove ? null : missingTicketBranch(jid, repo ?? ROOT);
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

const autoRank = (to: string): number => {
  if (to === "needs-human") {
    return 3;
  }
  if (to === "rejected") {
    return 2;
  }
  return to === "build" ? 1 : 0;
};

function autoMove(jid: string): void {
  const cur = loadJob(jid).stage;
  const legal = [...(transitions(loadJob(jid))[cur] ?? [])].sort(
    (a, b) => autoRank(a) - autoRank(b),
  );
  let first: Refused | null = null;
  for (const to of legal) {
    try {
      applyMove(jid, to);
      return;
    } catch (e) {
      if (!(e instanceof Refused)) {
        throw e;
      }
      first ??= e;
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
    const bad = names.filter((n) => !EXTRA_REVIEWERS.has(n));
    need(
      !bad.length,
      `unknown reviewers [${bad
        .sort()
        .map((b) => `'${b}'`)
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

/** Record what the agent is doing right now, so the board can show it between stage changes. */
export function cmdNote(jid: string, text: string): void {
  serialized(() => {
    need(text.trim(), "note text is empty");
    const job = loadJob(jid);
    job.activity = [...(job.activity ?? []), { ts: now(), text: text.trim().slice(0, 200) }].slice(
      -30,
    );
    saveJob(job);
    audit("note", jid, text.trim().slice(0, 200));
  });
}

/** Set (or clear, with empty text) the user's note for one stage of one job. */
export function cmdBrief(jid: string, stage: string, text: string): void {
  serialized(() => {
    const job = loadJob(jid);
    need(stage in transitions(job), `no stage ${pyRepr(stage)}`);
    const briefs = (job.briefs ??= {});
    const t = text.trim().slice(0, 1000);
    if (t) {
      briefs[stage] = t;
    } else {
      delete briefs[stage];
    }
    saveJob(job);
    audit("brief", jid, `${stage}: ${t.slice(0, 100)}`);
  });
}

/** Python repr() of a str, for messages and audit lines that quote text. */
export function pyRepr(s: string): string {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  let out = "";
  for (const ch of s) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "\\") {
      out += "\\\\";
    } else if (ch === q) {
      out += `\\${q}`;
    } else if (ch === "\n") {
      out += "\\n";
    } else if (ch === "\r") {
      out += "\\r";
    } else if (ch === "\t") {
      out += "\\t";
    } else if (code < 0x20 || code === 0x7f) {
      out += `\\x${code.toString(16).padStart(2, "0")}`;
    } else {
      out += ch;
    }
  }
  return `${q}${out}${q}`;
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
    const p = resolve(dir, name);
    need(
      p.startsWith(`${dir}/`) && p.endsWith(".md") && existsSync(p),
      `no job file ${pyRepr(name)}`,
    );
    const text = readFileSync(p, "utf8");
    const count = text.split(oldText).length - 1;
    need(count === 1, `old text must appear exactly once in ${name}, found ${count}`);
    const out = text.split(oldText).join(newText);
    need(editAllowed(text, out), "that edit changes a STATUS:-style line, which steers the stages");
    const tmp = join(
      resolve(p, ".."),
      `.edit-${process.pid}-${Math.random().toString(36).slice(2)}`,
    );
    writeFileSync(tmp, out);
    renameSync(tmp, p);
    audit(
      "edit",
      jid,
      `${name}: ${pyRepr(oldText.slice(0, 60))} -> ${pyRepr(newText.slice(0, 60))}`,
    );
    if (name === SPEC_FILE && job.approvals.spec) {
      job.approvals.spec_sha = fileSha(p);
      saveJob(job);
    }
  });
}

export function cmdStanding(...args: string[]): void {
  serialized(() => {
    const rules = standingRules();
    if (!args.length) {
      console.log(rules.map((r, i) => `${i + 1}. ${r}`).join("\n") || "no standing rules");
      return;
    }
    need(fromChatBar(), "standing rules change only from the board's chat bar");
    const [op, ...rest] = args;
    let text = rest.join(" ").split(/\s+/).filter(Boolean).join(" ").slice(0, 300);
    if (op === "add" && text) {
      rules.push(text);
    } else if (
      op === "rm" &&
      /^\d+$/.test(text) &&
      Number(text) >= 1 &&
      Number(text) <= rules.length
    ) {
      text = rules.splice(Number(text) - 1, 1)[0] ?? "";
    } else {
      die("usage: standing | standing add <text> | standing rm <number>");
    }
    mkdirSync(STATE, { recursive: true });
    writeFileSync(join(STATE, "standing.md"), rules.map((r) => `- ${r}\n`).join(""));
    audit(`standing-${op}`, "", text.slice(0, 200));
    console.log(`standing rules now: ${rules.length}`);
  });
}

export const ACT_MINUTES = 30;
const ACT_FILE = join(STATE, "act-until");

/** When Act mode, turned on from chat, runs out; empty when it is off or has run out. */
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
    const until = new Date(Date.now() + ACT_MINUTES * 60_000)
      .toISOString()
      .replace(/\.\d{3}Z$/, "Z");
    mkdirSync(STATE, { recursive: true });
    writeFileSync(ACT_FILE, `${until}\n`, { mode: 0o600 });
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
    const d = jobdir(jid);
    need(job.stage === "ship", `${jid} is at ${job.stage}`);
    need(!job.commit, "already committed");
    need(!branchHasCommit(job), "the branch already holds a commit");
    need(existsSync(join(d, "pr-body.md")), "pr-body.md missing");
    const msg = join(d, "commit.md");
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
    const checks = kv(join(d, `round-${job.round}`, CHECKS_FILE));
    need(checks["GATE"] === "PASS", "no passing gate in this round");
    need(
      checks["TREE"] === fingerprint(cwd),
      "working tree changed since the gate passed, rerun the gate",
    );
    const hits = protectedHits(cwd, baseOf(job));
    need(!hits.length, `protected paths touched: ${hits.join(", ")}`);
    need(git(["add", "-A"], cwd).code === EXIT.ok, "git add failed");
    const r = git(["commit", "-F", msg], cwd);
    need(r.code === EXIT.ok, `git commit refused: ${(r.stdout + r.stderr).trim().slice(-600)}`);
    job.commit = job.tip = git(["rev-parse", "HEAD"], cwd).stdout.trim();
    saveJob(job);
    audit("commit", jid, job.commit);
    console.log(job.commit);
  });
}

/** Board only: start a review job of a finished build job's branch, with its base and tip filled in. */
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
    for (let n = 2; existsSync(jobdir(rid)); n++) {
      rid = `${jid}-review-${n}`;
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

/** Finish a job at ship whose work was committed on its branch outside the board. */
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

/** Remove what finished jobs left behind: clean worktrees, branches whose work is in main, and landed ready jobs. */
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
    for (const repo of new Set(allJobs().map((j) => j.repo ?? ROOT))) {
      git(["worktree", "prune"], repo);
    }
    const real = (p: string) => Bun.spawnSync(["realpath", p]).stdout.toString().trim() || p;
    const owners = new Map(
      allJobs()
        .filter((j) => j.worktree)
        .map((j) => [real(j.worktree ?? ""), j]),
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

/** Stop a job the user no longer wants: it moves to rejected, a clean worktree goes, the branch stays. */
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

export function cmdUnblock(jid: string): void {
  serialized(() => {
    humanOnly();
    const job = loadJob(jid);
    need(job.stage === "needs-human", `${jid} is at ${job.stage}`);
    const review = job.review;
    const parked = job.parked_from || "";
    const retry = parked in compOf(job).custom ? parked : "";
    job.stage = retry || (review ? parked || "scope" : job.prove ? parked || "prove" : "build");
    job.polished = false;
    job.round_limit = job.round + config().max_rounds;
    job.note = "";
    if (job.worktree) {
      if (review) {
        const r = git(["reset", "--hard", review.head], job.worktree);
        need(
          r.code === EXIT.ok,
          `could not restore the reviewed commit: ${r.stderr.trim().slice(-300)}`,
        );
      }
      releaseHooks(job);
      job.tip = git(["rev-parse", "HEAD"], job.worktree).stdout.trim();
    }
    saveJob(job);
    audit("unblock", jid, `-> ${job.stage}; round limit ${job.round_limit}`);
  });
}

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
      } catch (e) {
        if (!(e instanceof Refused)) {
          throw e;
        }
        job = loadJob(job.id);
      }
    }
    const s = job.stage;
    let action: string;
    if (TERMINAL.has(s)) {
      action = "done";
    } else if (waitingOnHuman(job)) {
      action = "hold";
    } else if (running < cap) {
      action = "run";
      running++;
    } else {
      action = "wait";
    }
    console.log(`${action}\t${job.id}\t${s}\t${hintFor(job)}`);
  }
}

/** Block until a job that waits on the user no longer does, so an agent can resume without being told. */
export function cmdWait(seconds: string): void {
  need(
    /^\d+$/.test(seconds) && Number(seconds) > 0 && Number(seconds) <= 3600,
    "wait takes a number of seconds, 1 to 3600",
  );
  const held = allJobs()
    .filter(waitingOnHuman)
    .map((j) => j.id)
    .sort();
  if (!held.length) {
    console.log("nothing waits on you. Run `JOB queue`.");
    return;
  }
  const deadline = Date.now() + Number(seconds) * 1000;
  while (Date.now() < deadline) {
    Bun.sleepSync(Math.min(2000, Math.max(0, deadline - Date.now())));
    const freed = held.filter((i) => !waitingOnHuman(loadJob(i)));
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
