import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EXIT, need } from "../../lib/errors.ts";
import { cleanCommitMessage, hookDepsMissing, installHookDeps } from "../repo/commit-prep.ts";
import { enforce } from "../logic/enforce.ts";
import { postState } from "../logic/human.ts";
import { workflowOf } from "../logic/workflow.ts";
import {
  branchHasCommit,
  dropMergedBranch,
  fingerprint,
  git,
  protectedHits,
  releaseWorktree,
} from "../repo/repo.ts";
import {
  CHECKS_FILE,
  POST_REQUEST_FILE,
  audit,
  baseOf,
  jobdir,
  kv,
  loadJob,
  now,
  saveJob,
} from "../state.ts";
import { cmdCreate } from "./create.ts";
import { humanOnly, serialized } from "./shared.ts";

const COMMIT_ERROR_CHARS = 600;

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
