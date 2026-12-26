import { existsSync } from "node:fs";
import { replaceFile } from "../../lib/plain-file.ts";
import { join } from "node:path";
import { EXIT, need } from "../../lib/errors.ts";
import { commitTitle, hookDepsMissing, runBeforeCommit } from "../repo/commit-prep.ts";
import { commitHooks, hookDepsCommand, messageAfter } from "../repo/hooks.ts";
import { enforce } from "../logic/enforce.ts";
import { canOpenPr, postState } from "../logic/human.ts";
import { type Opened, openPrRecorded } from "../repo/open-pr.ts";
import { workflowOf } from "../logic/workflow.ts";
import {
  branchHasCommit,
  dropMergedBranch,
  fingerprint,
  git,
  landOnTarget,
  protectedHits,
  releaseWorktree,
  switchToJobBranch,
} from "../repo/repo.ts";
import {
  CHECKS_FILE,
  OPEN_PR_REQUEST_FILE,
  POST_REQUEST_FILE,
  audit,
  baseOf,
  dropGateLogs,
  jobdir,
  kv,
  loadJob,
  now,
  repoOf,
  saveJob,
} from "../state.ts";
import { cmdCreate } from "./create.ts";
import { humanOnly, serialized } from "./shared.ts";

const COMMIT_ERROR_CHARS = 600;
const FIRST_REPEAT_SUFFIX = 2;

function messageAfterHooks(worktree: string, jid: string, title: string): string {
  const hooks = commitHooks(worktree, jid, title);
  if (!hooks) {
    return title;
  }
  const refused = runBeforeCommit(hooks.command, worktree);
  need(!refused, `a commit hook refused: ${refused}`);
  return messageAfter(hooks);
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
    const title = commitTitle(join(dir, "pr-body.md"));
    need(title, "pr-body.md needs a `Title: type(scope): subject` line");
    const cwd = job.worktree;
    need(cwd, "no worktree");
    if (hookDepsMissing(cwd)) {
      const failed = runBeforeCommit(hookDepsCommand(jid), cwd);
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
    const message = messageAfterHooks(cwd, jid, title);
    const res = git(["commit", "-m", message], cwd);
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
    for (let num = FIRST_REPEAT_SUFFIX; existsSync(jobdir(rid)); num++) {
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
    replaceFile(join(jobdir(jid), POST_REQUEST_FILE), `${now()}\n`);
    audit("post-comments", jid, "requested");
  });
}

export function cmdOpenPr(jid: string): void {
  serialized(() => {
    humanOnly();
    const job = loadJob(jid);
    need(canOpenPr(job), `${jid} has no pr-body.md to open a PR/MR from`);
    replaceFile(join(jobdir(jid), OPEN_PR_REQUEST_FILE), `${now()}\n`);
    audit("open-pr", jid, "requested");
  });
}

function reportOpened(jid: string, opened: Opened | null): void {
  if (opened) {
    console.log(opened.url);
    return;
  }
  console.error(`refused: ${jid} could not open the PR/MR, see openpr-requested.md`);
  process.exitCode = EXIT.fail;
}

export function cmdOpenPrQueued(jid: string): void {
  need(
    existsSync(join(jobdir(jid), OPEN_PR_REQUEST_FILE)),
    `${jid} has no openpr-requested.md: the user clicks Open PR/MR first`,
  );
  void openPrRecorded(jid).then((opened) => reportOpened(jid, opened));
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
    dropGateLogs(jid);
    releaseWorktree(job);
    saveJob(job);
    const notLanded = landOnTarget(repoOf(job), job.branch, job.target);
    if (notLanded) {
      console.error(notLanded);
    }
    const notSwitched = switchToJobBranch(repoOf(job), job.branch, job.target);
    if (notSwitched) {
      console.error(notSwitched);
    }
    dropMergedBranch(job);
    console.log(`${jid}: ship -> ready`);
  });
}
