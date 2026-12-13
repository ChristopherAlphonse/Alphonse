import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPush } from "../git.ts";
import { blockReason } from "./blocks.ts";

const sandbox = realpathSync(mkdtempSync(join(tmpdir(), "guard-git-")));
const repo = join(sandbox, "repo");
const savedRoot = process.env["ALPHONSE_ROOT"];

const git = (cwd: string, command: string) => {
  const result = Bun.spawnSync(["sh", "-c", `git ${command}`], { cwd });
  expect(result.exitCode).toBe(0);
};

beforeAll(() => {
  delete process.env["ALPHONSE_ROOT"];
  mkdirSync(repo);
  git(repo, "init -q -b feature");
  git(repo, "config user.email a@b && git config user.name a");
  git(repo, "commit -q --allow-empty -m x");
});

afterAll(() => {
  if (savedRoot !== undefined) {
    process.env["ALPHONSE_ROOT"] = savedRoot;
  }
  rmSync(sandbox, { recursive: true, force: true });
});

const reason = (segment: string, cwd = repo) => blockReason(() => checkPush(segment, cwd));

test("commands that are not a git commit or push pass untouched", () => {
  expect(reason("ls -la")).toBeNull();
  expect(reason("git status")).toBeNull();
  expect(reason("echo push --force")).toBeNull();
  expect(reason("")).toBeNull();
});

test("a plain push and a commit on a feature branch pass", () => {
  expect(reason("git push")).toBeNull();
  expect(reason("git push origin feature")).toBeNull();
  expect(reason("git push -u origin feature")).toBeNull();
  expect(reason("git commit -m x")).toBeNull();
});

test("force and delete forms of a push block", () => {
  for (const flags of [
    "--force",
    "--force-with-lease",
    "-f",
    "-uf",
    "--delete",
    "--mirror",
    "--prune",
  ]) {
    expect(reason(`git push ${flags} origin feature`)).toContain("force-pushes or deletes");
  }
  expect(reason("git push origin +feature")).toContain("force-pushes or deletes");
  expect(reason("git push origin :feature")).toContain("force-pushes or deletes");
});

test("a short flag bundle without f is not a force", () => {
  expect(reason("git push -u origin feature")).toBeNull();
  expect(reason("git push -vn origin feature")).toBeNull();
});

test("git options before the verb are skipped, the verb is still found", () => {
  expect(reason("git -C . push --force origin feature")).toContain("force-pushes");
});

test("quotes around the verb or the ref do not hide the push", () => {
  expect(reason(`git "push" -f origin feature`)).toContain("force-pushes");
});

test("a commit never gets the force check", () => {
  expect(reason("git commit -f -m x")).toBeNull();
});

test("on a feature branch, pushing to a trunk name blocks in every ref spelling", () => {
  for (const ref of [
    "main",
    "master",
    "+main",
    "refs/heads/main",
    "HEAD:main",
    "feature:refs/heads/master",
    "+feature:main",
  ]) {
    const why = reason(`git push origin ${ref}`);
    expect(why).not.toBeNull();
  }
  expect(reason("git push origin main")).toContain("pushes to the default branch");
});

test("the source side of a refspec is not the destination", () => {
  expect(reason("git push origin main:feature")).toBeNull();
  expect(reason("git push origin HEAD:feature")).toBeNull();
});

test("--all pushes every branch, trunk included", () => {
  expect(reason("git push --all origin")).toContain("default branch");
});

test("the trunk list also holds the remote's default branch", () => {
  const clone = join(sandbox, "clone");
  mkdirSync(clone);
  git(clone, "init -q -b feature");
  git(clone, "config user.email a@b && git config user.name a");
  git(clone, "commit -q --allow-empty -m x");
  git(clone, "update-ref refs/remotes/origin/trunk HEAD");
  git(clone, "symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/trunk");
  expect(reason("git push origin trunk", clone)).toContain("default branch");
  expect(reason("git push origin feature", clone)).toBeNull();
});

test("committing on main or master blocks, on a detached HEAD it does not", () => {
  const main = join(sandbox, "on-main");
  mkdirSync(main);
  git(main, "init -q -b main");
  git(main, "config user.email a@b && git config user.name a");
  git(main, "commit -q --allow-empty -m x");
  expect(reason("git commit -m x", main)).toContain("commits to main, the default branch");
  expect(reason("git push", main)).toContain("default branch");
  expect(reason("git push origin HEAD", main)).toContain("default branch");
  git(main, "checkout -q --detach");
  expect(reason("git commit -m x", main)).toBeNull();
});

test("git -C reads the branch of the named directory, not the session's", () => {
  const main = join(sandbox, "dash-c-main");
  mkdirSync(main);
  git(main, "init -q -b main");
  git(main, "-c user.email=a@b -c user.name=a commit -q --allow-empty -m x");
  expect(reason(`git -C ${repo} commit -m x`, main)).toBeNull();
  expect(reason(`git -C ${repo} push origin feature`, main)).toBeNull();
  expect(reason(`git -C ${main} commit -m x`, repo)).toContain("commits to main");
});

test("outside a git repo a commit or push has no branch to check", () => {
  expect(reason("git commit -m x", sandbox)).toBeNull();
  expect(reason("git push origin feature", sandbox)).toBeNull();
});

function reviewRoot(name: string, jobs: Record<string, string>) {
  const root = join(sandbox, name);
  mkdirSync(root);
  git(root, "init -q -b feature/theirs");
  git(root, "config user.email a@b && git config user.name a");
  git(root, "commit -q --allow-empty -m x");
  for (const [id, text] of Object.entries(jobs)) {
    const dir = join(root, ".planning", "alphonse", "jobs", id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "job.json"), text);
  }
  return root;
}

test("a review job blocks pushes to its head, with or without an origin/ prefix", () => {
  const root = reviewRoot("rv-prefix", {
    "rv-1": JSON.stringify({ review: { head_ref: "origin/feature/theirs" } }),
    "rv-2": JSON.stringify({ review: { head_ref: "upstream/feature/other" } }),
  });
  expect(reason("git push origin feature/theirs", root)).toContain("under review in job rv-1");
  expect(reason("git push origin feature/other", root)).toContain("under review in job rv-2");
  expect(reason("git push origin HEAD", root)).toContain("under review in job rv-1");
  expect(reason("git push origin unrelated", root)).toBeNull();
});

test("a review of a branch some build job owns is the user's to push", () => {
  const root = reviewRoot("rv-own", {
    "rv-1": JSON.stringify({ review: { head_ref: "origin/feature/theirs" } }),
    "bd-1": JSON.stringify({ branch: "feature/theirs" }),
  });
  expect(reason("git push origin feature/theirs", root)).toBeNull();
});

test("a job file that is missing, broken or not an object is ignored", () => {
  const root = reviewRoot("rv-bad", {
    broken: "{not json",
    list: "[1,2]",
    empty: JSON.stringify({ review: "origin/x" }),
  });
  expect(reason("git push origin feature/theirs", root)).toBeNull();
  expect(reason("git commit -m x", root)).toBeNull();
});

test("a commit inside a review worktree blocks, but a commit elsewhere does not", () => {
  const tree = join(sandbox, "rv-tree", "wt");
  const root = reviewRoot("rv-tree", {
    "rv-1": JSON.stringify({ review: { head_ref: "origin/zzz" }, worktree: tree }),
  });
  mkdirSync(tree);
  expect(reason("git commit -m x", tree)).toContain("worktree of review job rv-1");
  expect(reason("git commit -m x", root)).toBeNull();
});

test("ALPHONSE_ROOT points the guard at the jobs of another checkout", () => {
  const root = reviewRoot("rv-env", {
    "rv-1": JSON.stringify({ review: { head_ref: "origin/feature/theirs" } }),
  });
  const elsewhere = join(sandbox, "elsewhere");
  mkdirSync(elsewhere);
  git(elsewhere, "init -q -b feature/theirs");
  git(elsewhere, "config user.email a@b && git config user.name a");
  git(elsewhere, "commit -q --allow-empty -m x");
  expect(reason("git push origin feature/theirs", elsewhere)).toBeNull();
  process.env["ALPHONSE_ROOT"] = root;
  try {
    expect(reason("git push origin feature/theirs", elsewhere)).toContain("rv-1");
  } finally {
    delete process.env["ALPHONSE_ROOT"];
  }
});
