import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { EXIT, need } from "../../lib/errors.ts";
import { git, gitFiles } from "../../lib/git.ts";
import {
  ARCHIVE,
  type Job,
  ROOT,
  STATE,
  TERMINAL,
  allJobs,
  audit,
  baseOf,
  config,
  jobdir,
  pathMatches,
  repoOf,
  isDir,
} from "../state.ts";

const GIT_ERROR_TAIL_CHARS = 200;

export { git, gitFiles };
export { detectStack as detectStackFiles } from "../state.ts";

export function resolveRepo(path: string): string {
  const repo = resolve(ROOT, path);
  const ok =
    isDir(repo) &&
    (() => {
      const top = git(["rev-parse", "--show-toplevel"], repo);
      return top.code === EXIT.ok && realpathSync(top.stdout.trim()) === realpathSync(repo);
    })();
  need(ok, `--repo ${path} is not the top of a git repo`);
  return realpathSync(repo);
}

export function resolveReview(
  baseRef: string,
  headRef: string,
  repo = ROOT,
): Job["review"] & object {
  for (const ref of [baseRef, headRef]) {
    need(ref && !ref.startsWith("-"), `bad ref '${ref}'`);
  }
  const rev = (ref: string): string => {
    const result = git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], repo);
    need(result.code === EXIT.ok, `unknown ref ${ref}`);
    return result.stdout.trim();
  };
  const head = rev(headRef);
  const base = rev(baseRef);
  const mb = git(["merge-base", base, head], repo);
  need(mb.code === EXIT.ok, "the refs share no history");
  const mergeBase = mb.stdout.trim();
  need(
    git(["diff", "--quiet", mergeBase, head], repo).code === EXIT.fail,
    "nothing to review: the diff is empty",
  );
  return { base_ref: baseRef, head_ref: headRef, base: mergeBase, head };
}

export function changedFiles(cwd: string, base = "HEAD"): string[] {
  const tracked = gitFiles(["diff", "--name-only", "--no-renames", "-z", base], cwd);
  const fresh = gitFiles(["ls-files", "--others", "--exclude-standard", "-z"], cwd);
  return [...new Set([...tracked, ...fresh])].sort();
}

export const buildFiles = (job: Job): string[] =>
  changedFiles(job.worktree || repoOf(job), baseOf(job));
const investigating = (job: Job): boolean => job.review?.mode === "investigate";

export function reviewFiles(job: Job): string[] {
  const review = job.review;
  if (!review || investigating(job)) {
    return [];
  }
  return gitFiles(["diff", "--name-only", "-z", review.base, review.head], repoOf(job));
}

const NEW_FILE_SOURCE = "/dev/null";

function untrackedDiff(cwd: string): string {
  return gitFiles(["ls-files", "--others", "--exclude-standard", "-z"], cwd)
    .map((file) => git(["diff", "--no-index", "--", NEW_FILE_SOURCE, file], cwd).stdout)
    .join("");
}

/**
 * The job's change as one unified diff: base to head for a review job, and the worktree
 * against its base for a build job, untracked files included. Reads only: nothing is staged.
 * Empty when the job has no diff, such as an investigate job or a build job with no worktree yet.
 */
export function jobDiff(job: Job): string {
  if (job.review) {
    return investigating(job)
      ? ""
      : git(["diff", job.review.base, job.review.head], repoOf(job)).stdout;
  }
  if (!job.worktree) {
    return "";
  }
  return git(["diff", baseOf(job)], job.worktree).stdout + untrackedDiff(job.worktree);
}

/** Whether {@link jobDiff} can have anything to show, without running git. */
export const mayHaveDiff = (job: Job): boolean =>
  job.review ? !investigating(job) : Boolean(job.worktree);

export function diffFiles(job: Job): string[] {
  try {
    if (job.review) {
      return reviewFiles(job);
    }
    return job.worktree ? buildFiles(job) : [];
  } catch {
    return [];
  }
}

function ticketBranchName(jid: string): string {
  const [ticket = jid] = /^[a-z]+-\d+(?=-|$)/.exec(jid) ?? [];
  return `feature/${ticket.toUpperCase()}`;
}

const branchExists = (name: string, repo: string): boolean =>
  git(["rev-parse", "--verify", "--quiet", `refs/heads/${name}`], repo).code === EXIT.ok;

const INTEGRATION_BRANCHES = new Set(["main", "master"]);

export function targetBranch(repo: string): string | null {
  const name = git(["symbolic-ref", "--quiet", "--short", "HEAD"], repo).stdout.trim();
  return name && !INTEGRATION_BRANCHES.has(name) ? name : null;
}

export function prepareTicketBranch(job: Job, repo: string): void {
  const name = ticketBranchName(job.id);
  if (!branchExists(name, repo)) {
    const made = git(["branch", name], repo);
    need(made.code === EXIT.ok, `could not create ${name}: ${made.stderr.trim()}`);
  }
  const target = targetBranch(repo);
  if (target) {
    job.target = target;
  }
}

function ticketBranch(jid: string, repo: string): string {
  const name = ticketBranchName(jid);
  need(branchExists(name, repo), `branch ${name} does not exist: it is created with the job`);
  return name;
}

export function landOnTarget(repo: string, branch: string | null, target?: string): string | null {
  const canLand = branch && target && branchExists(target, repo);
  if (!canLand) {
    return null;
  }
  const forward = git(["merge-base", "--is-ancestor", target, branch], repo);
  if (forward.code !== EXIT.ok) {
    return `${target} has moved on, so ${branch} was not landed: rebase it, then merge`;
  }
  const checkedOut =
    git(["symbolic-ref", "--quiet", "--short", "HEAD"], repo).stdout.trim() === target;
  if (checkedOut && git(["status", "--porcelain"], repo).stdout.trim()) {
    return `${target} has uncommitted files, so ${branch} was not landed: merge it yourself`;
  }
  const moved = checkedOut
    ? git(["merge", "--ff-only", branch], repo)
    : git(["fetch", ".", `${branch}:${target}`], repo);
  return moved.code === EXIT.ok
    ? null
    : `${branch} was not landed on ${target}: ${moved.stderr.trim()}`;
}

export function switchToJobBranch(
  repo: string,
  branch: string | null,
  target?: string,
): string | null {
  const needsSwitch = branch && !target && branchExists(branch, repo);
  if (!needsSwitch) {
    return null;
  }
  const current = git(["symbolic-ref", "--quiet", "--short", "HEAD"], repo).stdout.trim();
  if (current === branch) {
    return null;
  }
  const where = current || "a detached head";
  if (git(["status", "--porcelain"], repo).stdout.trim()) {
    return `${repo} has uncommitted files, so it stays on ${where}: run git switch ${branch}`;
  }
  const moved = git(["switch", branch], repo);
  return moved.code === EXIT.ok
    ? null
    : `could not switch ${repo} to ${branch}: ${moved.stderr.trim()}`;
}

export function makeWorktree(job: Job): void {
  if (job.worktree) {
    return;
  }
  const wt = join(ROOT, ".worktrees", job.id);
  const branch = job.review ? null : ticketBranch(job.id, repoOf(job));
  const cmd = job.review
    ? ["worktree", "add", "--detach", wt, job.review.head]
    : ["worktree", "add", wt, branch ?? ""];
  const result = git(cmd, repoOf(job));
  need(result.code === EXIT.ok, `worktree failed: ${result.stderr.trim()}`);
  job.worktree = wt;
  job.branch = branch;
  const head = git(["rev-parse", "HEAD"], wt).stdout.trim();
  job.base_commit = head; // key order is part of the job.json format
  job.base_tip = head;
  job.tip = head;
}

export function releaseHooks(job: Job): void {
  const wt = job.worktree;
  const hdir = join(STATE, "hooks", job.id);
  if (wt && existsSync(wt)) {
    const result = git(["config", "--worktree", "--get", "core.hooksPath"], wt);
    if (result.code === EXIT.ok && result.stdout.trim() === hdir) {
      git(["config", "--worktree", "--unset", "core.hooksPath"], wt);
    }
  }
  rmSync(hdir, { recursive: true, force: true });
}

/** A finished job leaves no folder behind. A tree with uncommitted files is kept, so nothing is lost. */
export function releaseWorktree(job: Job): void {
  const wt = job.worktree;
  if (!wt) {
    return;
  }
  if (existsSync(wt)) {
    if (git(["status", "--porcelain"], wt).stdout.trim()) {
      console.error(`kept ${wt}: it has uncommitted files`);
      return;
    }
    const result = git(["worktree", "remove", wt], repoOf(job));
    if (result.code !== EXIT.ok) {
      console.error(`kept ${wt}: ${result.stderr.trim().slice(-GIT_ERROR_TAIL_CHARS)}`);
      return;
    }
  }
  rmSync(join(STATE, "hooks", job.id), { recursive: true, force: true });
  git(["worktree", "prune"], repoOf(job));
  job.worktree = null;
  audit("release", job.id, `removed ${wt}`);
}

/** Tree hash of the working tree, computed in a scratch index so the real one is untouched. */
export function fingerprint(cwd: string): string {
  const dir = mkdtempSync(join(tmpdir(), "alphonse-idx-"));
  const env = { ...process.env, GIT_INDEX_FILE: join(dir, "index") };
  try {
    for (const args of [
      ["read-tree", "HEAD"],
      ["add", "-A"],
    ]) {
      const [subcommand] = args;
      need(git(args, cwd, env).code === EXIT.ok, `git ${subcommand} failed`);
    }
    return git(["write-tree"], cwd, env).stdout.trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function branchHasCommit(job: Job): boolean {
  const wt = job.worktree;
  if (!wt || !existsSync(wt)) {
    return false;
  }
  const head = git(["rev-parse", "HEAD"], wt).stdout.trim();
  return Boolean(head) && head !== baseOf(job);
}

export const protectedHits = (cwd: string, base = "HEAD"): string[] =>
  changedFiles(cwd, base).filter((file) => pathMatches(file, config().protected_paths));

export function branchLanded(job: Job): boolean {
  const repo = repoOf(job);
  const ref = (name: string): string | null =>
    git(["rev-parse", "--verify", "--quiet", name], repo).stdout.trim() || null;
  const main = ref("refs/heads/main") ?? ref("refs/heads/master");
  const tip = (job.branch ? ref(`refs/heads/${job.branch}`) : null) ?? job.tip ?? job.commit;
  const hasResolvableTips = main && tip && ref(`${tip}^{commit}`);
  if (!hasResolvableTips) {
    return false;
  }
  if (git(["merge-base", "--is-ancestor", tip, main], repo).code === EXIT.ok) {
    return true;
  }
  const base = git(["merge-base", tip, main], repo).stdout.trim();
  const files = base ? git(["diff", "--name-only", "--no-renames", "-z", base, tip], repo) : null;
  if (!files || files.code !== EXIT.ok) {
    return false;
  }
  const names = files.stdout.split("\0").filter(Boolean);
  const env = { ...process.env, GIT_LITERAL_PATHSPECS: "1" };
  return (
    git(["diff", "--quiet", "--no-ext-diff", main, tip, "--", ...names], repo, env).code === EXIT.ok
  );
}

export function dropMergedBranch(job: Job): void {
  const branch = job.branch;
  const repo = repoOf(job);
  const branchExistsLocally =
    branch &&
    git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], repo).code === EXIT.ok;
  if (!branchExistsLocally) {
    return;
  }
  const usedByLiveJob = allJobs().some(
    (other) =>
      other.id !== job.id &&
      !TERMINAL.has(other.stage) &&
      other.branch === branch &&
      repoOf(other) === repo,
  );
  if (usedByLiveJob) {
    console.error(`kept branch ${branch}: another job still uses it`);
    return;
  }
  let what: string;
  if (git(["branch", "-d", branch], repo).code === EXIT.ok) {
    what = "merged";
  } else if (branchLanded(job) && git(["branch", "-D", branch], repo).code === EXIT.ok) {
    what = "landed";
  } else {
    console.error(`kept branch ${branch}: not merged yet`);
    return;
  }
  audit("release", job.id, `deleted ${what} branch ${branch}`);
  console.log(`deleted ${what} branch ${branch}`);
}

export function archiveJob(job: Job): void {
  const src = jobdir(job.id);
  const dest = join(ARCHIVE, job.id);
  if (existsSync(dest)) {
    console.error(`kept ${job.id} on the board: ${dest} already exists`);
    return;
  }
  mkdirSync(ARCHIVE, { recursive: true });
  renameSync(src, dest);
  audit("archive", job.id, `moved to ${relative(ROOT, dest)}`);
  console.log(`archived ${job.id}`);
}

export const worktreeDirs = (): string[] => {
  const dir = join(ROOT, ".worktrees");
  return existsSync(dir)
    ? readdirSync(dir)
        .sort()
        .map((name) => join(dir, name))
        .filter((path) => statSync(path).isDirectory())
    : [];
};
