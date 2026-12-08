// Git, worktrees and branches for a job. Ported from bin/job (Phase 6d, the parts the transitions need).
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
import { EXIT, need } from "../lib/errors.ts";
import { git, gitFiles, gitOut } from "../lib/git.ts";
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
} from "./state.ts";

const GIT_ERROR_TAIL_CHARS = 200;

export { git, gitFiles, gitOut };
export { detectStack as detectStackFiles } from "./state.ts";

/** Validate --repo: it must be the top of a git repo. */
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
export const investigating = (job: Job): boolean => job.review?.mode === "investigate";

export function reviewFiles(job: Job): string[] {
  const review = job.review;
  if (!review || investigating(job)) {
    return [];
  }
  return gitFiles(["diff", "--name-only", "-z", review.base, review.head], repoOf(job));
}

/** The job's own diff so far, or nothing when there is no worktree to read it from. */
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

/** A build job works on feature/<TICKET>. It must already exist: the alphonse never creates a branch. */
function ticketBranchName(jid: string): string {
  const match = /^[a-z]+-\d+(?=-|$)/.exec(jid);
  return `feature/${(match ? match[0] : jid).toUpperCase()}`;
}

const branchExists = (name: string, repo: string): boolean =>
  git(["rev-parse", "--verify", "--quiet", `refs/heads/${name}`], repo).code === EXIT.ok;

/** The branch a build job needs that does not exist yet, or null when it is there. */
export function missingTicketBranch(jid: string, repo: string): string | null {
  const name = ticketBranchName(jid);
  return branchExists(name, repo) ? null : name;
}

function ticketBranch(jid: string, repo: string): string {
  const name = ticketBranchName(jid);
  need(
    branchExists(name, repo),
    `branch ${name} does not exist. Create it yourself (and keep the main working tree off it); the alphonse never creates a branch`,
  );
  return name;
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

/** Remove the guard hooks an earlier version installed, so only the repo's own hooks run. */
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
      need(git(args, cwd, env).code === EXIT.ok, `git ${args[0]} failed`);
    }
    return git(["write-tree"], cwd, env).stdout.trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** True when an agent or the user committed on the job's worktree branch. */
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

/** True when the job's work is in main: its tip is an ancestor of main, or every file it changed is identical there. */
export function branchLanded(job: Job): boolean {
  const repo = repoOf(job);
  const ref = (name: string): string | null =>
    git(["rev-parse", "--verify", "--quiet", name], repo).stdout.trim() || null;
  const main = ref("refs/heads/main") ?? ref("refs/heads/master");
  const tip = (job.branch ? ref(`refs/heads/${job.branch}`) : null) ?? job.tip ?? job.commit;
  if (!main || !tip || !ref(`${tip}^{commit}`)) {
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

/** Delete a finished job's branch, but only if its work is in main and no live job still uses it. */
export function dropMergedBranch(job: Job): void {
  const branch = job.branch;
  const repo = repoOf(job);
  if (
    !branch ||
    git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], repo).code !== EXIT.ok
  ) {
    return;
  }
  if (
    allJobs().some(
      (other) =>
        other.id !== job.id &&
        !TERMINAL.has(other.stage) &&
        other.branch === branch &&
        repoOf(other) === repo,
    )
  ) {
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

/** A ready job whose work is in main leaves the board. Its folder moves to archive/; the audit log stays. */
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
