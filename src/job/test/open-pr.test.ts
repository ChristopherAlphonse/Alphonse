import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Refused } from "../../lib/errors.ts";
import { prContent } from "../repo/pr-body.ts";
import { forgeOf, realRun } from "../repo/open-pr.ts";

const BIN = join(import.meta.dir, "..", "..", "..", "bin");
const GITHUB_REMOTE = "https://github.com/o/r.git";
let root = "";
let fakeBin = "";
let remote = "";
let log = "";

const sh = (cwd: string, ...args: string[]) => Bun.spawnSync(args, { cwd });
const git = (cwd: string, ...a: string[]) => sh(cwd, "git", ...a);
const job = (...args: string[]) => {
  const r = Bun.spawnSync([process.execPath, join(BIN, "job.ts"), ...args], {
    cwd: root,
    env: {
      ...process.env,
      ALPHONSE_ROOT: root,
      ALPHONSE_NO_WATCH: "1",
      ALPHONSE_NO_SETUP: "1",
      PATH: `${fakeBin}:${process.env["PATH"] ?? ""}`,
    },
  });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
};
const dir = (id: string) => join(root, ".planning", "alphonse", "jobs", id);
const calls = () => (existsSync(log) ? readFileSync(log, "utf8") : "");
const fake = (name: string, script: string) => {
  writeFileSync(join(fakeBin, name), `#!/bin/sh\n${script}\n`);
  chmodSync(join(fakeBin, name), 0o755);
};
const fakeGh = (list: string) =>
  fake(
    "gh",
    `echo "gh $*" >> "${log}"
case "$1 $2" in
  "repo view") echo '{"defaultBranchRef":{"name":"main"}}' ;;
  "pr list") echo '${list}' ;;
  "pr create") cat > "${fakeBin}/body.txt"; echo "https://github.com/o/r/pull/7" ;;
  "pr edit") cat > "${fakeBin}/body.txt" ;;
esac`,
  );
const request = (id: string) => writeFileSync(join(dir(id), "openpr-requested.md"), "now\n");
const TITLE_REFUSAL = "pr-body.md needs a `Title: type(scope): subject` line";
const TESTS_REFUSAL = "pr-body.md needs a Tests or How to Test section";
const PR_BODY =
  "STATUS: READY\n\nTitle: feat: x\n\n## Summary\n\nwhy\n\n## Tests\n\nran it\n\n## Review notes\n\nnit\n";

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "alphonse-openpr-"));
  fakeBin = mkdtempSync(join(tmpdir(), "alphonse-openpr-bin-"));
  remote = mkdtempSync(join(tmpdir(), "alphonse-openpr-remote-"));
  log = join(fakeBin, "calls.log");
  git(remote, "init", "-q", "--bare", "-b", "main");
  git(root, "init", "-q", "-b", "main");
  git(root, "config", "user.email", "t@e.invalid");
  git(root, "config", "user.name", "T");
  writeFileSync(join(root, "a.ts"), "export {};\n");
  git(root, "add", "-A");
  git(root, "commit", "-qm", "init");
  git(root, "remote", "add", "origin", GITHUB_REMOTE);
  git(root, "config", `url.${remote}/.pushInsteadOf`, "https://github.com/o/r.git");
  git(root, "config", `url.${remote}.pushInsteadOf`, GITHUB_REMOTE);
});
afterAll(() => {
  for (const path of [root, fakeBin, remote]) {
    rmSync(path, { recursive: true, force: true });
  }
});

let count = 0;
function makeJob(): string {
  const id = `op-${++count}`;
  expect(job("create", id, "Open PR").code).toBe(0);
  const branch = `feature/OP-${count}`;
  const wt = join(root, ".worktrees", id);
  const added = git(root, "worktree", "add", "-q", wt, branch);
  expect(added.stderr.toString()).toBe("");
  const file = join(dir(id), "job.json");
  const data = JSON.parse(readFileSync(file, "utf8"));
  Object.assign(data, {
    branch,
    worktree: wt,
    base_commit: git(root, "rev-parse", "HEAD").stdout.toString().trim(),
  });
  writeFileSync(file, JSON.stringify(data, null, 2));
  writeFileSync(join(dir(id), "pr-body.md"), PR_BODY);
  writeFileSync(join(wt, `${id}.ts`), "export const x = 1;\n");
  return id;
}

beforeEach(() => {
  rmSync(log, { force: true });
  git(root, "config", "--unset-all", "remote.origin.url");
  git(root, "config", "remote.origin.url", GITHUB_REMOTE);
  rmSync(join(remote, "hooks", "pre-receive"), { force: true });
});

test("the PR body runs from Title to the end of Tests and drops STATUS and Review notes", () => {
  expect(prContent(PR_BODY)).toEqual({
    title: "feat: x",
    body: "## Summary\n\nwhy\n\n## Tests\n\nran it",
  });
  const review =
    "Title: t\n\n## Review notes\n\nnit\n\n## Summary\n\ns\n\n**Tests**\n\nt\n\n## Rollout\n\nr\n";
  expect(prContent(review)).toEqual({ title: "t", body: "## Summary\n\ns\n\n**Tests**\n\nt" });
});

test("a PR body without a Title or a Tests section is refused with the reason", () => {
  expect(() => prContent("## Tests\n\nx")).toThrow(new Refused(TITLE_REFUSAL));
  expect(() => prContent("Title: t\n\n## Summary\n\ns")).toThrow(new Refused(TESTS_REFUSAL));
});

test("the forge CLI follows the origin host, https or ssh, and an unknown host is refused", () => {
  for (const url of [
    GITHUB_REMOTE,
    "git@github.com:o/r.git",
    "ssh://git@github.example.com/o/r.git",
  ]) {
    expect(forgeOf(url)).toBe("gh");
  }
  for (const url of ["git@gitlab.example.com:o/x.git", "https://gitlab.com/o/r"]) {
    expect(forgeOf(url)).toBe("glab");
  }
  expect(() => forgeOf("git@bitbucket.org:o/r.git")).toThrow("bitbucket.org");
});

test("a dirty tree is committed, pushed and a draft PR is created against the default branch", () => {
  fakeGh("[]");
  const id = makeJob();
  const before = readFileSync(join(dir(id), "job.json"), "utf8");
  expect(job("openpr", id).code).not.toBe(0);
  request(id);
  const res = job("openpr", id);
  expect(res.err).toBe("");
  expect(res.out.trim()).toBe("https://github.com/o/r/pull/7");
  const wt = join(root, ".worktrees", id);
  expect(git(wt, "log", "-1", "--format=%s").stdout.toString().trim()).toBe("feat: x");
  expect(git(remote, "branch", "--list", `feature/OP-${count}`).stdout.toString()).toContain("OP-");
  expect(calls()).toContain("pr create --base main --head feature/OP-");
  expect(calls()).toContain("--draft");
  expect(readFileSync(join(fakeBin, "body.txt"), "utf8")).toBe(
    "## Summary\n\nwhy\n\n## Tests\n\nran it",
  );
  expect(readFileSync(join(dir(id), "pr-url.md"), "utf8")).toBe(
    "https://github.com/o/r/pull/7\ndraft\n",
  );
  expect(existsSync(join(dir(id), "openpr-requested.md"))).toBe(false);
  expect(readFileSync(join(dir(id), "job.json"), "utf8")).toBe(before);
});

test("an open PR is edited, not duplicated", () => {
  fakeGh('[{"number":7,"url":"https://github.com/o/r/pull/7","state":"OPEN","isDraft":false}]');
  const id = makeJob();
  request(id);
  expect(job("openpr", id).code).toBe(0);
  expect(calls()).toContain("pr edit 7 --title feat: x --body-file -");
  expect(calls()).not.toContain("pr create");
});

test("a merged PR is shown and no new one is created", () => {
  fakeGh('[{"number":3,"url":"https://github.com/o/r/pull/3","state":"MERGED","isDraft":false}]');
  const id = makeJob();
  request(id);
  expect(job("openpr", id).code).toBe(0);
  expect(calls()).not.toContain("pr create");
  expect(calls()).not.toContain("pr edit");
  expect(readFileSync(join(dir(id), "pr-url.md"), "utf8")).toBe(
    "https://github.com/o/r/pull/3\nmerged\n",
  );
});

test("a rejected push makes no PR call, records the reason and leaves an openpr queue row", () => {
  fakeGh("[]");
  const hook = join(remote, "hooks", "pre-receive");
  mkdirSync(join(remote, "hooks"), { recursive: true });
  writeFileSync(hook, "#!/bin/sh\necho GH013 protected branch >&2\nexit 1\n");
  chmodSync(hook, 0o755);
  const id = makeJob();
  request(id);
  expect(job("openpr", id).code).not.toBe(0);
  expect(calls()).not.toContain("pr create");
  expect(readFileSync(join(dir(id), "openpr-requested.md"), "utf8")).toContain("git push rejected");
  expect(job("queue").out).toContain(`openpr\t${id}\t`);
});

test("an unknown host is refused naming the host", () => {
  fakeGh("[]");
  git(root, "config", "remote.origin.url", "git@bitbucket.org:o/r.git");
  const id = makeJob();
  request(id);
  expect(job("openpr", id).code).not.toBe(0);
  expect(readFileSync(join(dir(id), "openpr-requested.md"), "utf8")).toContain("bitbucket.org");
  expect(calls()).toBe("");
});

test("a GitLab remote creates the MR with glab against the forge's default branch", () => {
  fake(
    "glab",
    `echo "glab $*" >> "${log}"
case "$1 $2" in
  "repo view") echo '{"default_branch":"master"}' ;;
  "mr list") echo '[]' ;;
  "mr create") cat > /dev/null; echo "https://gitlab.example.com/o/r/-/merge_requests/9" ;;
esac`,
  );
  git(root, "config", "remote.origin.url", "git@gitlab.example.com:o/r.git");
  git(root, "config", `url.${remote}.pushInsteadOf`, "git@gitlab.example.com:o/r.git");
  const id = makeJob();
  request(id);
  expect(job("openpr", id).code).toBe(0);
  expect(calls()).toContain("mr create --source-branch feature/OP-");
  expect(calls()).toContain("--target-branch master");
  expect(calls()).toContain("--description-file - --yes --push=false --draft");
});

test("a sandboxed hook keeps the environment it was given, without the SSH agent", async () => {
  const kept = await realRun(["/bin/sh", "-c", 'echo "$KEPT:$SSH_AUTH_SOCK"'], root, {
    env: { KEPT: "yes" },
  });
  expect(kept.stdout).toBe("yes:\n");
});
