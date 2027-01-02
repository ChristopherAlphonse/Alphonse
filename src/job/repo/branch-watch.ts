import { git } from "../../lib/git.ts";
import { uniq } from "../../lib/value.ts";
import { ROOT, allJobs, loadJob, repoOf } from "../state.ts";
import { ticketBranchName } from "./repo.ts";

const BRANCHES = "refs/heads/";
const CHECKED_OUT = "HEAD";
const SHORT_SHA = 7;

/** What each branch of a repository points at, and which branch its checkout is on. */
export type Branches = ReadonlyMap<string, string>;

function branchesOf(repo: string): Branches {
  const listed = git(["for-each-ref", "--format=%(refname) %(objectname)", BRANCHES], repo);
  const onBranch = git(["symbolic-ref", "--quiet", CHECKED_OUT], repo).stdout.trim();
  const head = onBranch || git(["rev-parse", CHECKED_OUT], repo).stdout.trim();
  const rows = listed.stdout.split("\n").filter(Boolean);
  return new Map([
    [CHECKED_OUT, head],
    ...rows.map((row): [string, string] => {
      const at = row.lastIndexOf(" ");
      return [row.slice(0, at), row.slice(at + 1)];
    }),
  ]);
}

const short = (value: string): string =>
  value.startsWith(BRANCHES) ? value.slice(BRANCHES.length) : value.slice(0, SHORT_SHA);

function describe(name: string, was: string | undefined, is: string | undefined): string {
  if (name === CHECKED_OUT) {
    return `the checkout went from ${short(was ?? "")} to ${short(is ?? "")}`;
  }
  if (!was) {
    return `branch ${short(name)} appeared`;
  }
  return is
    ? `branch ${short(name)} moved from ${short(was)} to ${short(is)}`
    : `branch ${short(name)} was deleted`;
}

/**
 * The branch changes that no job explains, one line each. A change is explained when the branch is
 * in `jobBranches` or ends at the tip of one, which is how the board lands a job on its target.
 * Nothing explains a switched checkout, because Alphonse never switches it.
 */
export function strayChanges(
  before: Branches,
  after: Branches,
  jobBranches: readonly string[],
): string[] {
  const own = new Set(jobBranches.map((name) => BRANCHES + name));
  const explained = new Set([...own].flatMap((name) => after.get(name) ?? []));
  return uniq([...before.keys(), ...after.keys()])
    .filter((name) => before.get(name) !== after.get(name))
    .filter(
      (name) => name === CHECKED_OUT || !(own.has(name) || explained.has(after.get(name) ?? "")),
    )
    .map((name) => describe(name, before.get(name), after.get(name)));
}

const jobBranches = (): string[] =>
  allJobs().flatMap((job) => [ticketBranchName(job.id), ...(job.branch ? [job.branch] : [])]);

/**
 * Notes where every branch of the project, and of the job's own repository, points now. Call the
 * result after the job's pass to get what changed that no job explains.
 */
export function watchBranches(jid: string): () => string[] {
  const repos = uniq([ROOT, repoOf(loadJob(jid))]);
  const before = repos.map(branchesOf);
  return () =>
    repos.flatMap((repo, index) =>
      strayChanges(before[index] ?? new Map(), branchesOf(repo), jobBranches()),
    );
}
