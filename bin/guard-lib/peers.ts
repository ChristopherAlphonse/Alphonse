import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { block } from "./block.ts";
import { alphonseRoot, readJobs, realOrSame } from "./git.ts";
import { words } from "./shell.ts";

export function realpathOfExistingPrefix(path: string): string {
  let head = resolve(path);
  let tail = "";
  while (!existsSync(head) && dirname(head) !== head) {
    tail = join(basename(head), tail);
    head = dirname(head);
  }
  const real = existsSync(head) ? realpathSync(head) : head;
  return tail ? join(real, tail) : real;
}

type JobTree = { id: string; worktree: string; branch: string };

// These verbs bring another branch's commits or files into the current tree; log and diff only read, so they stay allowed.
const IMPORTING_VERBS = new Set([
  "merge",
  "cherry-pick",
  "rebase",
  "pull",
  "checkout",
  "switch",
  "restore",
  "reset",
  "read-tree",
  "show",
  "am",
]);
const REMOTE_PREFIX = /^(?:origin|upstream)\//;
const PEER_HELP =
  "Each job owns its own worktree and branch. Do not read, copy or merge another job's work: finish your own job, and if it depends on the other one, report BLOCKED with the reason so the user decides the order. Do not retry here or look for a bypass.";

const treesByRoot = new Map<string, JobTree[]>();

function jobTrees(cwd: string): JobTree[] {
  const root = alphonseRoot(cwd);
  if (!root) {
    return [];
  }
  const cached = treesByRoot.get(root);
  if (cached) {
    return cached;
  }
  let jobs: ReturnType<typeof readJobs>;
  try {
    jobs = readJobs(root);
  } catch {
    return [];
  }
  const trees = jobs.flatMap(({ id, job }) => {
    const worktree = typeof job["worktree"] === "string" ? realOrSame(job["worktree"]) : "";
    const branch = typeof job["branch"] === "string" ? job["branch"] : "";
    return worktree ? [{ id, worktree, branch }] : [];
  });
  treesByRoot.set(root, trees);
  return trees;
}

const isInside = (path: string, tree: string): boolean =>
  path === tree || path.startsWith(tree + sep);

function peersOf(cwd: string): JobTree[] {
  const trees = jobTrees(cwd);
  const here = realOrSame(cwd);
  const own = trees.find((tree) => isInside(here, tree.worktree));
  return own ? trees.filter((tree) => tree.id !== own.id) : [];
}

const expandHome = (raw: string): string =>
  raw === "~" || raw.startsWith("~/") ? `${homedir()}${raw.slice("~".length)}` : raw;

function peerAt(path: string, cwd: string, peers: JobTree[]): JobTree | undefined {
  const full = realpathOfExistingPrefix(resolve(cwd, expandHome(path)));
  return peers.find((peer) => isInside(full, peer.worktree));
}

export function checkPeerPath(cwd: string, path: string) {
  const peer = peerAt(path, cwd, peersOf(cwd));
  if (peer) {
    block(`writing ${path}, inside the worktree of job ${peer.id}. ${PEER_HELP}`);
  }
}

export function checkPeers(segment: string, cwd: string) {
  const peers = peersOf(cwd);
  if (!peers.length) {
    return;
  }
  const segmentWords = words(segment);
  const pathPeer = segmentWords
    .filter((word) => word.includes("/") || word.startsWith("."))
    .map((word) => peerAt(word.replace(/^[^=]*=/, ""), cwd, peers))
    .find(Boolean);
  if (pathPeer) {
    block(`\`${segment}\` reaches into the worktree of job ${pathPeer.id}. ${PEER_HELP}`);
  }
  const isGit = segmentWords.includes("git");
  const importing = isGit && segmentWords.some((word) => IMPORTING_VERBS.has(word));
  if (!importing) {
    return;
  }
  const names = segmentWords.map((word) => word.replace(REMOTE_PREFIX, "").split(":")[0] ?? "");
  const branchPeer = peers.find((peer) => peer.branch && names.includes(peer.branch));
  if (branchPeer) {
    block(
      `\`${segment}\` pulls in branch ${branchPeer.branch} of job ${branchPeer.id}. ${PEER_HELP}`,
    );
  }
}
