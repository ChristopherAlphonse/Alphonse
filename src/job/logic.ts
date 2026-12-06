// Stage rules: which moves are legal and what justifies them, plus what the board reads. Ported from bin/job (Phase 6b).
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { EXIT, Refused, die, need } from "../lib/errors.ts";
import { NODES, type Comp, compileState, pipeline, readState } from "./pipeline.ts";
import {
  branchHasCommit,
  changedFiles,
  diffFiles,
  fingerprint,
  git,
  gitFiles,
  makeWorktree,
} from "./repo.ts";
import {
  BASE_REVIEWERS,
  BUILD_REVIEW_FILE,
  CHECKS_FILE,
  HUMAN_STAGES,
  type Job,
  LESSONS_FILE,
  ROOT,
  SENSITIVE,
  SOURCE_SUFFIXES,
  SPEC_FILE,
  TEST_PATHS,
  TERMINAL,
  addLesson,
  audit,
  auditLines,
  baseOf,
  config,
  fileSha,
  jobdir,
  kv,
  pathMatches,
  repoOf,
  saveJob,
  sectionItems,
  standingRules,
  stackMap,
  suffix,
} from "./state.ts";
import { type Obj, arr, txt } from "../lib/value.ts";

export const QUICK = ["spec", "build", "ship"]; // a quick build keeps the spec approval and the gate, and skips the rest

export const workflowOf = (job: Job): string =>
  job.review ? "review" : job.prove ? "prove" : "build";

/** The compiled pipeline this job runs: its workflow's, cut down to QUICK for a quick build, or without shape for a lean one. */
export function compOf(job: Job): Comp {
  const route = job.route;
  if (route !== "quick" && route !== "lean") {
    const comp = pipeline(ROOT)[workflowOf(job)];
    need(comp, "no such workflow");
    return comp;
  }
  const state = readState(ROOT);
  state.order["build"] = arr(state.order["build"]).filter((x) =>
    route === "quick" ? QUICK.includes(txt(x)) : x !== "shape",
  );
  const build = compileState(state)["build"];
  need(build, "no build workflow");
  return build;
}

export function transitions(job: Job): Record<string, Set<string>> {
  const comp = compOf(job);
  if (workflowOf(job) !== "build") {
    return comp.transitions;
  }
  const after = comp.next[job.gate_for || "build"] || comp.next["build"] || "ready";
  return { ...comp.transitions, gate: new Set([after, "build", "needs-human"]) };
}

export function hintFor(job: Job): string {
  const hint = compOf(job).hints[job.stage] ?? "";
  const codes = job.stage === (job.review ? "review" : "build");
  const stack = hint && codes ? stackMap(diffFiles(job), new Set()) : "";
  const forward = [...(transitions(job)[job.stage] ?? [])]
    .filter((x) => !["build", "needs-human", "rejected"].includes(x))
    .sort();
  let out = hint + (hint && forward.length ? ` | on success advance to: ${forward[0]}` : "");
  if (stack) {
    out += ` | suggested stack skills (file -> skill, from this job's diff; load the one for the file you edit): ${stack}`;
  } else if (hint && job.stage === "build" && !job.review) {
    out +=
      " | no stack skill suggested yet: pick by the files you touch (.ts -> typescript-strict-style, .py -> python), then run `job stack <id>`";
  }
  if (hint && job.stage === "review" && !job.reviewers.includes("security")) {
    const hot = diffFiles(job).filter((f) => SENSITIVE.test(f));
    const names = [
      ...new Set([...job.reviewers.filter((r) => !BASE_REVIEWERS.includes(r)), "security"]),
    ]
      .sort()
      .join(",");
    out += hot.length
      ? ` | sensitive paths in the diff (${hot.slice(0, 5).join(", ")}): run \`job route <id> ${names}\` to add the security reviewer`
      : "";
  }
  if (hint && job.stage === "build" && existsSync(join(jobdir(job.id), LESSONS_FILE))) {
    out += ` | ${LESSONS_FILE} in the job folder lists what failed in earlier rounds: read it before you start`;
  }
  if (hint && job.stage === "build-review" && job.review_blockers?.length) {
    const earlier = job.review_blockers
      .map((b) => b.text)
      .join("; ")
      .slice(0, 600);
    out += ` | RE-REVIEW: check only that these earlier blocking findings are fixed. Anything new is a note for the PR body and cannot send the job back: ${earlier}`;
  }
  const note = job.briefs?.[job.stage];
  out +=
    hint && note
      ? ` | USER NOTE for this stage, follow it: ${note.split(/\s+/).filter(Boolean).join(" ")}`
      : "";
  const rules = standingRules();
  return (
    out +
    (hint && rules.length
      ? ` | USER STANDING RULES for every job, follow them: ${rules.join("; ")}`
      : "")
  );
}

export function sourceAndTests(job: Job, cwd: string): [string[], string[]] {
  const cfg = config();
  const testsP = cfg.test_paths.length ? cfg.test_paths : TEST_PATHS;
  const srcP = cfg.source_paths;
  const files = changedFiles(cwd, baseOf(job));
  const tests = files.filter((f) => pathMatches(f, testsP));
  const src = files.filter(
    (f) =>
      !tests.includes(f) &&
      (srcP.length ? pathMatches(f, srcP) : SOURCE_SUFFIXES.has(suffix(f).toLowerCase())),
  );
  return [src, tests];
}

const bumpRound = (job: Job): string => {
  job.round += 1;
  return job.round > job.round_limit ? "needs-human" : "build";
};

type Justify = (job: Job, d: string, rd: string, to: string) => string;

const fromShape: Justify = (_job, d, _rd, to) => {
  if (to === "rejected") {
    need(existsSync(join(d, "rejection.md")), "rejection.md missing");
  } else {
    need(kv(join(d, "shape.md"))["STATUS"] === "READY", "shape.md needs STATUS: READY");
  }
  return to;
};

const fromSpec: Justify = (job, d, _rd, to) => {
  need(existsSync(join(d, SPEC_FILE)), "spec.md missing");
  need(job.approvals.spec, "spec not approved by the user");
  need(
    job.approvals.spec_sha === fileSha(join(d, SPEC_FILE)),
    "spec changed since the user approved it",
  );
  job.round = 1;
  makeWorktree(job);
  return to;
};

const fromBuild: Justify = (job, d, _rd, to) => {
  const build = kv(join(d, "build.md"));
  if (to === "gate") {
    need(build["STATUS"] === "READY", "build.md needs STATUS: READY");
    const [src] = sourceAndTests(job, job.worktree || repoOf(job));
    if (src.length && !build["NO-TESTS"]) {
      need(
        sectionItems(join(d, "build.md"), "Tests added").length,
        "build.md needs a `## Tests added` section listing each test and the claim it covers, or `NO-TESTS: <reason>` under the STATUS line",
      );
    }
    job.gate_for = "build";
  } else if (to === "needs-human") {
    need(build["STATUS"] === "BLOCKED", "build.md needs STATUS: BLOCKED");
  }
  return to;
};

const fromGate: Justify = (job, _d, rd, to) => {
  const g = kv(join(rd, CHECKS_FILE))["GATE"];
  need(g, "run `job gate` first");
  if (to === "build") {
    need(g === "FAIL", "gate passed, nothing to rebuild");
    return bumpRound(job);
  }
  need(g === "PASS", "the gate has not passed");
  return to;
};

const fromPolish: Justify = (job, d, rd, to) => {
  const s = kv(join(d, "polish.md"))["STATUS"];
  if (to === "gate") {
    need(s === "DONE", "polish.md needs STATUS: DONE");
    job.polished = true;
    job.gate_for = "polish";
    try {
      rmFile(join(rd, CHECKS_FILE));
    } catch {
      // no checks file yet
    }
  } else if (to === "build") {
    need(s === "REWORK", "polish.md needs STATUS: REWORK");
    return bumpRound(job);
  }
  return to;
};

const rmFile = (p: string) => rmSync(p, { force: true });

const fromShip: Justify = (job, d, rd, to) => {
  if (to === "ready") {
    need(existsSync(join(d, "pr-body.md")), "pr-body.md missing");
    let tip = job.commit;
    if (!tip && branchHasCommit(job)) {
      // An agent's commit gets the same check as the Commit locally button: what ships is what the gate passed.
      const wt = job.worktree ?? "";
      const checks = kv(join(rd, CHECKS_FILE));
      need(checks["GATE"] === "PASS", "no passing gate in this round: run `job gate` first");
      const tree = fingerprint(wt);
      need(tree === checks["TREE"], "the worktree changed since the gate passed: rerun `job gate`");
      need(
        revParse("HEAD^{tree}", wt) === tree,
        "the worktree has uncommitted changes: commit them, then rerun `job gate`",
      );
      tip = revParse("HEAD", wt);
    }
    need(tip, "nothing committed: commit the branch or click Commit locally");
    job.tip = tip;
  } else if (to === "build") {
    return bumpRound(job);
  }
  return to;
};

const revParse = (ref: string, cwd: string): string => {
  const r = git(["rev-parse", ref], cwd);
  need(r.code === EXIT.ok, `git rev-parse failed: ${r.stderr.trim().slice(-200)}`);
  return r.stdout.trim();
};

const FINDING = /^\s*[-*]\s+\[(blocker|major|minor|nit)\]\s+`?([^\s`:]+):(\d+)/i;

/** Findings in build-review.md: `- [blocker] path/file.py:42 what is wrong ... VERIFIED (read)`. */
function reviewFindings(
  path: string,
): { severity: string; file: string; text: string; blocks: boolean }[] {
  const out = [];
  for (const line of existsSync(path) ? readFileSync(path, "utf8").split(/\r?\n/) : []) {
    const m = FINDING.exec(line);
    if (m) {
      const sev = (m[1] ?? "").toLowerCase();
      const verified = /VERIFIED \((read|ran)\)/.test(line) && !line.includes("[ASSUMPTION]");
      out.push({
        severity: sev,
        file: m[2] ?? "",
        text: line.trim().slice(2).trim(),
        blocks: (sev === "blocker" || sev === "major") && verified,
      });
    }
  }
  return out;
}

/** One reviewer, no reconcile or verify: only a verified blocker or major finding can send the job back. */
const fromBuildReview: Justify = (job, d, rd, to) => {
  const verdict = kv(join(d, BUILD_REVIEW_FILE))["VERDICT"];
  if (to === "needs-human") {
    need(verdict === "BLOCKED", `${BUILD_REVIEW_FILE} needs VERDICT: BLOCKED`);
    return to;
  }
  const gated = kv(join(rd, CHECKS_FILE))["TREE"];
  const wt = job.worktree;
  if (wt && gated && fingerprint(wt) !== gated) {
    job.note = "build-review changed the worktree, and a reviewer never edits code";
    return "needs-human";
  }
  if (to === "build") {
    need(verdict === "CHANGES", `${BUILD_REVIEW_FILE} needs VERDICT: CHANGES`);
    let blocking = reviewFindings(join(d, BUILD_REVIEW_FILE)).filter((f) => f.blocks);
    const earlier = job.review_blockers ?? [];
    if (earlier.length) {
      const seen = new Set(earlier.map((e) => e.file));
      blocking = blocking.filter((f) => seen.has(f.file));
      need(
        blocking.length,
        "this is a re-review: only an earlier blocking finding that is still not fixed can send the job back. New findings are notes for the PR body, so write VERDICT: PASS",
      );
    }
    need(
      blocking.length,
      "VERDICT: CHANGES needs a finding like `- [blocker] path:line ... VERIFIED (read)` (or VERIFIED (ran)). Minor and [ASSUMPTION] findings are notes: write VERDICT: PASS",
    );
    job.review_blockers = [...earlier, ...blocking.map((f) => ({ file: f.file, text: f.text }))];
    addLesson(
      job.id,
      `Round ${job.round}: build-review sent it back`,
      blocking.map((f) => f.text),
    );
    return bumpRound(job);
  }
  need(verdict === "PASS", `${BUILD_REVIEW_FILE} needs VERDICT: PASS, CHANGES or BLOCKED`);
  return to;
};

const JUSTIFY_FROM: Record<string, Justify> = {
  shape: fromShape,
  spec: fromSpec,
  build: fromBuild,
  gate: fromGate,
  "build-review": fromBuildReview,
  polish: fromPolish,
  ship: fromShip,
};

export function fromCustom(d: string, cur: string, to: string): string {
  const s = kv(join(d, `${cur}.md`))["STATUS"];
  if (to === "needs-human") {
    need(s === "BLOCKED", `${cur}.md needs STATUS: BLOCKED`);
  } else {
    need(s === "READY", `${cur}.md needs STATUS: READY`);
  }
  return to;
}

/** Check the files that justify cur -> to. Returns the real target and mutates job. */
export function justify(job: Job, cur: string, to: string): string {
  const d = jobdir(job.id);
  const rd = join(d, `round-${job.round}`);
  let real = to;
  if (cur in compOf(job).custom) {
    real = fromCustom(d, cur, to);
  } else {
    const fn = JUSTIFY_FROM[cur];
    if (fn) {
      real = fn(job, d, rd, to);
    }
  }
  if (real === "build") {
    job.polished = false;
  }
  return real;
}

export function justifyReview(job: Job, cur: string, to: string): string {
  const d = jobdir(job.id);
  const rd = join(d, "round-1");
  if (cur in compOf(job).custom) {
    return fromCustom(d, cur, to);
  }
  if (to === "needs-human") {
    need(kv(join(d, "blocked.md"))["STATUS"] === "BLOCKED", "blocked.md needs STATUS: BLOCKED");
  } else if (cur === "scope" && to === "rejected") {
    need(existsSync(join(d, "rejection.md")), "rejection.md missing");
  } else if (cur === "scope") {
    need(kv(join(d, "scope.md"))["STATUS"] === "READY", "scope.md needs STATUS: READY");
  } else if (cur === "review") {
    const missing = job.reviewers.filter(
      (r) => !["PASS", "CHANGES"].includes(kv(join(rd, `review-${r}.md`))["VERDICT"] ?? ""),
    );
    need(!missing.length, `missing reviews: ${missing.join(", ")}`);
  } else if (cur === "reconcile") {
    need(kv(join(d, "reconcile.md"))["STATUS"] === "READY", "reconcile.md needs STATUS: READY");
  } else if (cur === "verify") {
    need(kv(join(d, "verified.md"))["STATUS"] === "READY", "verified.md needs STATUS: READY");
  } else if (cur === "prove") {
    need(
      ["PASS", "FAIL"].includes(kv(join(d, "uat.md"))["STATUS"] ?? ""),
      "uat.md needs STATUS: PASS or STATUS: FAIL",
    );
  } else if (cur === "report") {
    const r = kv(join(d, "report.md"));
    need(
      r["STATUS"] === "READY" && /^\d+$/.test(r["FINDINGS"] ?? ""),
      "report.md needs STATUS: READY and FINDINGS: <n>",
    );
  }
  return to;
}

const AUDIT_STAGE: Record<string, string> = {
  create: "shape",
  "create-review": "scope",
  "create-prove": "prove",
  violation: "needs-human",
  retire: "rejected",
};

/** What the audit log says happened to a job, to cross-check job.json against. */
export function auditedState(
  jid: string,
  lines: Obj[] = auditLines(),
): { stage: string | null; spec: boolean; commit: string | null } {
  const st: { stage: string | null; spec: boolean; commit: string | null } = {
    stage: null,
    spec: false,
    commit: null,
  };
  for (const e of lines) {
    if (e["job"] !== jid) {
      continue;
    }
    const a = txt(e["action"]);
    const human = e["actor"] === "human";
    const detail = txt(e["detail"]);
    if (a === "start") {
      st.stage = detail;
    } else if (a in AUDIT_STAGE) {
      st.stage = AUDIT_STAGE[a] ?? null;
    } else if (a === "advance") {
      st.stage = detail.split(" -> ")[1] ?? null;
    } else if (a === "unblock") {
      st.stage = /-> (\S+?);/.exec(detail)?.[1] ?? "build";
    } else if (a === "approve" && human) {
      st.spec = true;
    } else if (a === "commit" && human) {
      st.commit = detail;
    }
  }
  return st;
}

function worktreeProblems(job: Job, wt: string): string[] {
  const probs: string[] = [];
  const want = job.branch ? `refs/heads/${job.branch}` : "";
  if (git(["symbolic-ref", "-q", "HEAD"], wt).stdout.trim() !== want) {
    probs.push("worktree is not on the job's branch");
  }
  if (job.review) {
    // Compare to the reviewed commit, so a commit cannot hide an edit to tracked files.
    const edited = gitFiles(["diff", "--name-only", "-z", job.review.head], wt);
    if (edited.length) {
      probs.push(`a reviewer edited tracked files: ${edited.slice(0, 5).join(", ")}`);
    }
  }
  return probs;
}

/** Detect tampering the OS cannot prevent when the agent shares the user's file permissions. */
export function integrityProblems(job: Job, lines?: Obj[]): string[] {
  const probs: string[] = [];
  const a = auditedState(job.id, lines);
  if (a.stage !== job.stage) {
    probs.push(`job.json says ${job.stage} but the audit log says ${a.stage}`);
  }
  if (Boolean(job.approvals.spec) !== a.spec) {
    probs.push("spec approval in job.json does not match a human approval in the audit log");
  }
  if ((job.commit || null) !== a.commit) {
    probs.push("commit in job.json does not match a human commit in the audit log");
  }
  if (job.worktree && existsSync(job.worktree)) {
    probs.push(...worktreeProblems(job, job.worktree));
  }
  return probs;
}

/** The one stage spec advances to (build in the compiled pipeline). */
export function specForward(job: Job): string {
  const tos = [...(transitions(job)["spec"] ?? [])]
    .filter((x) => x !== "needs-human" && x !== "rejected")
    .sort();
  need(
    tos.length === 1,
    `spec has no single forward stage: ${tos.length ? `[${tos.join(", ")}]` : "none"}`,
  );
  return tos[0] ?? "";
}

/** Fail closed: any mismatch parks the job on the user and stops the caller. */
export function enforce(job: Job): void {
  if (TERMINAL.has(job.stage) || HUMAN_STAGES.has(job.stage)) {
    return;
  }
  // Legacy/inconsistent state: spec was approved but the stage never moved. Complete the transition deterministically.
  if (job.stage === "spec" && workflowOf(job) === "build") {
    const spec = join(jobdir(job.id), SPEC_FILE);
    if (existsSync(spec) && job.approvals.spec && job.approvals.spec_sha === fileSha(spec)) {
      const cur = job.stage;
      let real: string;
      try {
        real = justify(job, cur, specForward(job));
      } catch (e) {
        if (!(e instanceof Refused)) {
          throw e;
        }
        job.parked_from = cur;
        job.stage = "needs-human";
        job.note = `spec approved but could not start build: ${e.message}`;
        saveJob(job);
        audit("violation", job.id, job.note);
        return die(`${job.id} parked on the user: ${job.note}`);
      }
      job.stage = real;
      saveJob(job);
      audit("advance", job.id, `${cur} -> ${real}`);
      console.error(`${job.id}: reconciled approved spec -> ${real}`);
      return;
    }
  }
  const probs = integrityProblems(job);
  if (!probs.length) {
    return;
  }
  job.parked_from = job.stage;
  job.stage = "needs-human";
  job.note = probs.join("; ");
  saveJob(job);
  audit("violation", job.id, job.note);
  die(`${job.id} parked on the user: ${job.note}`);
}

export const specApproved = (job: Job): boolean => {
  const spec = join(jobdir(job.id), SPEC_FILE);
  return (
    existsSync(spec) && Boolean(job.approvals.spec) && job.approvals.spec_sha === fileSha(spec)
  );
};

export function waitingOnHuman(job: Job): boolean {
  const d = jobdir(job.id);
  const s = job.stage;
  if (HUMAN_STAGES.has(s)) {
    return true;
  }
  if (s === "spec") {
    // An edited spec.md needs a new approval, so it waits on the user again.
    return existsSync(join(d, SPEC_FILE)) && !specApproved(job);
  }
  if (s === "ship") {
    return (
      existsSync(join(d, "pr-body.md")) &&
      existsSync(join(d, "commit.md")) &&
      !job.commit &&
      !branchHasCommit(job)
    );
  }
  return false;
}

/** What the user must do, and why, for a job that waits on them. null when it does not. */
export function needsYou(job: Job): Obj | null {
  if (!waitingOnHuman(job)) {
    return null;
  }
  if (job.stage === "spec") {
    return {
      action: "Approve spec",
      files: "spec.md",
      why: "Nothing is built until you approve spec.md, and editing it later cancels the approval.",
      todo: "Read spec.md under Files, then click Approve spec.",
    };
  }
  if (job.stage === "ship") {
    return {
      action: "Commit locally",
      files: "pr-body.md and commit.md",
      why: "The gate passed and the PR body and commit message are written. The branch still has no commit.",
      todo: "Read pr-body.md and commit.md under Files, then commit the branch or click Commit locally.",
    };
  }
  return {
    action: "Unblock",
    files: "blocked.md",
    why: job.note || "The job stopped and cannot continue on its own.",
    todo: "Read blocked.md or the activity log to see why. Then click Unblock to grant more rounds, or leave it parked.",
  };
}

/** The skill the job's current stage is fixed to, from its node. */
export function stageSkill(job: Job): string {
  const node = NODES[job.stage];
  if (node) {
    return txt(node["skill"]);
  }
  return txt(compOf(job).custom[job.stage]?.["skill"] ?? "");
}

export function snapshot(job: Job): Obj {
  const d = jobdir(job.id);
  const rd = join(d, `round-${job.round}`);
  const reviews = job.review
    ? Object.fromEntries(
        job.reviewers.map((r) => [r, kv(join(rd, `review-${r}.md`))["VERDICT"] ?? null]),
      )
    : {};
  const files = existsSync(d) ? walkMd(d) : [];
  const waiting = waitingOnHuman(job);
  return {
    ...Object.fromEntries(Object.entries(job)),
    kind: workflowOf(job),
    report: kv(join(d, job.prove ? "uat.md" : "report.md")),
    gate: kv(join(rd, CHECKS_FILE))["GATE"] ?? null,
    reviews,
    files,
    needs_human: waiting,
    needs: needsYou(job),
    stage_skill: stageSkill(job),
    can_approve: job.stage === "spec" && waiting,
    can_commit: job.stage === "ship" && waiting,
    can_review:
      workflowOf(job) === "build" &&
      job.stage === "ready" &&
      Boolean(job.tip || job.commit) &&
      job.tip !== job.base_commit &&
      !job.review_job,
  };
}
const walkMd = (dir: string): string[] => {
  const out: string[] = [];
  const go = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) {
        go(p);
      } else if (n.endsWith(".md")) {
        out.push(relative(dir, p));
      }
    }
  };
  go(dir);
  return out.sort();
};
