import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { block } from "./block.ts";
import { isRecord } from "./rules.ts";
import { words } from "./shell.ts";

const NOT_FOUND = -1;
const NEXT_WORD = 1;
const GIT_TIMEOUT_MS = 3000;
const FORCE_OR_DELETE_PREFIXES = ["+", ":", "--force", "--delete", "--mirror", "--prune"];

const gitOut = (cwd: string, ...args: string[]) => {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: GIT_TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
  const isStopped = result.signal !== null;
  if (isStopped) {
    block(`git did not answer within ${GIT_TIMEOUT_MS} ms, so the branch cannot be checked`);
  }
  return result.status === 0 ? result.stdout.trim() : "";
};

function trunks(cwd: string): string[] {
  const head = gitOut(cwd, "symbolic-ref", "--short", "refs/remotes/origin/HEAD").replace(
    /^origin\//,
    "",
  );
  return ["main", "master", head].filter(Boolean);
}

function pushDestinations(commandWords: string[], at: number) {
  const args = commandWords.slice(at + NEXT_WORD);
  const [, ...refs] = args.filter((arg) => !arg.startsWith("-"));
  const destinations = refs.map((ref) =>
    (ref.includes(":") ? (ref.split(":").pop() ?? "") : ref).replace(/^\+|^refs\/heads\//g, ""),
  );
  return { args, destinations };
}

const TRUNK_HELP =
  "Work on a feature branch in your own worktree, commit there, push that branch and open a PR or MR. If you cannot get onto a branch, stop and tell the user. Do not retry here, rename around it, or look for a bypass.";

function checkTrunk(
  segment: string,
  commandWords: string[],
  at: number,
  verb: string,
  cwd: string,
) {
  const trunk = trunks(cwd);
  const here = gitOut(cwd, "rev-parse", "--abbrev-ref", "HEAD");
  if (verb === "commit") {
    if (trunk.includes(here)) {
      block(`\`${segment}\` commits to ${here}, the default branch. ${TRUNK_HELP}`);
    }
    return;
  }
  const { args, destinations } = pushDestinations(commandWords, at);
  const toTrunk =
    destinations.some(
      (name) => trunk.includes(name) || (name === "HEAD" && trunk.includes(here)),
    ) ||
    (!destinations.length && trunk.includes(here)) ||
    args.includes("--all");
  if (toTrunk) {
    block(`\`${segment}\` pushes to the default branch. ${TRUNK_HELP}`);
  }
}

type ReviewJob = { id: string; head: string; worktree: string };
type Json = Record<string, unknown>;

export function alphonseRoot(cwd: string): string | null {
  const fromEnv = process.env["ALPHONSE_ROOT"];
  if (fromEnv && existsSync(join(fromEnv, ".planning", "alphonse"))) {
    return fromEnv;
  }
  for (let dir = cwd; dirname(dir) !== dir; dir = dirname(dir)) {
    if (existsSync(join(dir, ".planning", "alphonse", "jobs"))) {
      return dir;
    }
  }
  return null;
}

const readJob = (path: string): Json => {
  try {
    const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
    return isRecord(raw) ? raw : {};
  } catch {
    return {};
  }
};

const jobsByRoot = new Map<string, { id: string; job: Json }[]>();

export function readJobs(root: string) {
  const cached = jobsByRoot.get(root);
  if (cached) {
    return cached;
  }
  const dir = join(root, ".planning", "alphonse", "jobs");
  const jobs = readdirSync(dir).map((id) => ({ id, job: readJob(join(dir, id, "job.json")) }));
  jobsByRoot.set(root, jobs);
  return jobs;
}


function foreignReviews(cwd: string): ReviewJob[] {
  const root = alphonseRoot(cwd);
  if (!root) {
    return [];
  }
  const jobs = readJobs(root);
  const own = new Set(
    jobs.map(({ job }) => job["branch"]).filter((name) => typeof name === "string"),
  );
  return jobs.flatMap(({ id, job }) => {
    const review = job["review"];
    const ref = isRecord(review) ? review["head_ref"] : null;
    const head = typeof ref === "string" ? ref.replace(/^(origin|upstream)\//, "") : "";
    const worktree = typeof job["worktree"] === "string" ? job["worktree"] : "";
    return head && !own.has(head) ? [{ id, head, worktree }] : [];
  });
}

export const realOrSame = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

const REVIEW_HELP =
  "A review is read-only. Leave your findings as comments on the merge request, never as commits on the reviewed branch. Do not retry here, rename around it, or look for a bypass.";

function checkReview(
  segment: string,
  commandWords: string[],
  at: number,
  verb: string,
  cwd: string,
) {
  const reviews = foreignReviews(cwd);
  if (!reviews.length) {
    return;
  }
  const here = realOrSame(cwd);
  const inside = reviews.find((job) => {
    const tree = job.worktree && realOrSame(job.worktree);
    return tree && (here === tree || here.startsWith(tree + sep));
  });
  if (inside) {
    block(`\`${segment}\` runs inside the worktree of review job ${inside.id}. ${REVIEW_HELP}`);
  }
  if (verb === "commit") {
    return;
  }
  const { args, destinations } = pushDestinations(commandWords, at);
  const current = gitOut(cwd, "rev-parse", "--abbrev-ref", "HEAD");
  const dest = destinations.length ? destinations : [current];
  const hit = reviews.find((job) =>
    dest.some((name) => name === job.head || (name === "HEAD" && current === job.head)),
  );
  if (hit || args.includes("--all")) {
    const [firstReview] = reviews;
    const job = hit ?? firstReview;
    block(
      `\`${segment}\` pushes to ${hit?.head ?? "every branch"}, which is under review in job ${job?.id} and is not a branch Alphonse made for you. ${REVIEW_HELP}`,
    );
  }
}

export function checkPush(segment: string, cwd: string) {
  const commandWords = words(segment);
  const at = commandWords.findIndex((word) => word === "push" || word === "commit");
  const isGitCommitOrPush = at !== NOT_FOUND && commandWords.slice(0, at).includes("git");
  if (!isGitCommitOrPush) {
    return;
  }
  const verb = commandWords[at] ?? "";
  const dashC = commandWords.slice(0, at).lastIndexOf("-C");
  const dir = dashC === NOT_FOUND ? cwd : resolve(cwd, commandWords[dashC + NEXT_WORD] ?? ".");
  checkTrunk(segment, commandWords, at, verb, dir);
  checkReview(segment, commandWords, at, verb, dir);
  if (verb === "commit") {
    return;
  }
  for (const arg of commandWords.slice(at + NEXT_WORD)) {
    const shortForce = arg.startsWith("-") && !arg.startsWith("--") && arg.includes("f");
    const rewritesRemote =
      shortForce || FORCE_OR_DELETE_PREFIXES.some((prefix) => arg.startsWith(prefix));
    if (rewritesRemote) {
      block(`\`${segment}\` force-pushes or deletes a remote ref`);
    }
  }
}
