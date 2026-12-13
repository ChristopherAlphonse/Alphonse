import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { block } from "./block.ts";
import { isRecord } from "./rules.ts";
import { words } from "./shell.ts";

const gitOut = (cwd: string, ...args: string[]) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : "";
};

function trunks(cwd: string): string[] {
  const head = gitOut(cwd, "symbolic-ref", "--short", "refs/remotes/origin/HEAD").replace(
    /^origin\//,
    "",
  );
  return ["main", "master", head].filter(Boolean);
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
  const args = commandWords.slice(at + 1);
  const refs = args.filter((arg) => !arg.startsWith("-")).slice(1);
  const dest = refs.map((ref) =>
    (ref.includes(":") ? (ref.split(":").pop() ?? "") : ref).replace(/^\+|^refs\/heads\//g, ""),
  );
  const toTrunk =
    dest.some((name) => trunk.includes(name) || (name === "HEAD" && trunk.includes(here))) ||
    (!refs.length && trunk.includes(here)) ||
    args.includes("--all");
  if (toTrunk) {
    block(`\`${segment}\` pushes to the default branch. ${TRUNK_HELP}`);
  }
}

type ReviewJob = { id: string; head: string; worktree: string };
type Json = Record<string, unknown>;

function alphonseRoot(cwd: string): string | null {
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

/** Jobs that review a branch Alphonse did not make for the user. A review of a build job's own branch is the user's to push. */
function foreignReviews(cwd: string): ReviewJob[] {
  const root = alphonseRoot(cwd);
  if (!root) {
    return [];
  }
  const dir = join(root, ".planning", "alphonse", "jobs");
  const jobs = readdirSync(dir).map((id) => ({ id, job: readJob(join(dir, id, "job.json")) }));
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

const realOrSame = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

const REVIEW_HELP =
  "A review is read-only. Leave your findings as comments on the merge request, never as commits on the reviewed branch. Do not retry here, rename around it, or look for a bypass.";

/** A commit or push must never reach a branch under review that Alphonse did not make for the user. */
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
  const args = commandWords.slice(at + 1);
  const refs = args.filter((arg) => !arg.startsWith("-")).slice(1);
  const current = gitOut(cwd, "rev-parse", "--abbrev-ref", "HEAD");
  const dest = refs.length
    ? refs.map((ref) =>
        (ref.includes(":") ? (ref.split(":").pop() ?? "") : ref).replace(/^\+|^refs\/heads\//g, ""),
      )
    : [current];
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
  if (at < 0 || !commandWords.slice(0, at).includes("git")) {
    return;
  }
  const verb = commandWords[at] ?? "";
  const dashC = commandWords.slice(0, at).lastIndexOf("-C");
  const dir = dashC >= 0 ? resolve(cwd, commandWords[dashC + 1] ?? ".") : cwd;
  checkTrunk(segment, commandWords, at, verb, dir);
  checkReview(segment, commandWords, at, verb, dir);
  if (verb === "commit") {
    return;
  }
  for (const arg of commandWords.slice(at + 1)) {
    const shortForce = arg.startsWith("-") && !arg.startsWith("--") && arg.includes("f");
    if (
      shortForce ||
      ["+", ":", "--force", "--delete", "--mirror", "--prune"].some((prefix) =>
        arg.startsWith(prefix),
      )
    ) {
      block(`\`${segment}\` force-pushes or deletes a remote ref`);
    }
  }
}
