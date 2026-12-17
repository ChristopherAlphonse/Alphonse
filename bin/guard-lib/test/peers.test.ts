import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPeerPath, checkPeers } from "../peers.ts";
import { blockReason } from "./blocks.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "guard-peers-")));
const mine = join(root, ".worktrees", "a");
const theirs = join(root, ".worktrees", "b");
const savedRoot = process.env["ALPHONSE_ROOT"];

beforeAll(() => {
  delete process.env["ALPHONSE_ROOT"];
  for (const [id, worktree, branch] of [
    ["a", mine, "feature/A"],
    ["b", theirs, "feature/B"],
  ] as const) {
    mkdirSync(worktree, { recursive: true });
    const dir = join(root, ".planning", "alphonse", "jobs", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "job.json"), JSON.stringify({ worktree, branch }));
  }
  writeFileSync(join(theirs, "x.ts"), "export {};\n");
});

afterAll(() => {
  if (savedRoot !== undefined) {
    process.env["ALPHONSE_ROOT"] = savedRoot;
  }
  rmSync(root, { recursive: true, force: true });
});

const reason = (segment: string, cwd = mine) => blockReason(() => checkPeers(segment, cwd));

test("work inside a job's own worktree passes", () => {
  expect(reason("cat src/x.ts")).toBeNull();
  expect(reason("git merge origin/main")).toBeNull();
  expect(reason("git log feature/B")).toBeNull();
  expect(reason("git diff feature/B")).toBeNull();
});

test("reading or copying from another job's worktree blocks", () => {
  expect(reason("cp ../b/x.ts src/x.ts")).toContain("worktree of job b");
  expect(reason(`cat ${theirs}/x.ts`)).toContain("worktree of job b");
  expect(reason("git -C ../b diff")).toContain("worktree of job b");
  expect(reason("cd ../b")).toContain("worktree of job b");
  expect(reason("rsync --src=../b/new.ts .")).toContain("worktree of job b");
});

test("bringing in another job's branch blocks", () => {
  expect(reason("git merge feature/B")).toContain("branch feature/B of job b");
  expect(reason("git cherry-pick origin/feature/B")).toContain("of job b");
  expect(reason("git show feature/B:x.ts")).toContain("of job b");
  expect(reason("git checkout feature/B -- x.ts")).toContain("of job b");
});

test("outside any job worktree the rule does not apply", () => {
  expect(reason("cp .worktrees/b/x.ts /tmp/x.ts", root)).toBeNull();
  expect(reason("git merge feature/B", root)).toBeNull();
});

test("a file write into another job's worktree blocks, even to a file that does not exist yet", () => {
  expect(blockReason(() => checkPeerPath(mine, "../b/new.ts"))).toContain("worktree of job b");
  expect(blockReason(() => checkPeerPath(mine, "src/new.ts"))).toBeNull();
});
