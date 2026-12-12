import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const guard = join(import.meta.dir, "..", "..", "bin", "guard.ts");
const dir = realpathSync(mkdtempSync(join(tmpdir(), "guard-test-"))); // the guard compares real paths

const rules = {
  deny: ["rm -rf *"],
  ask: ["git commit*"],
  allow: ["ls*", "git push*", "git branch*", "echo*", "sed*", "uniq*", "find*", "*/bin/job *"],
  no_write: ["**/.env", "**/protected/**"],
  write_only: [],
};

function writeRules(value: unknown): string {
  const path = join(dir, `rules-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(path, JSON.stringify(value));
  return path;
}

const rulesPath = writeRules(rules);
const rulesAllowing = (p: string) => writeRules({ ...rules, ask: [], allow: [...rules.allow, p] });

function run(event: unknown, rulesFile = rulesPath) {
  const input = typeof event === "string" ? event : JSON.stringify(event);
  return Bun.spawnSync(["bun", guard, rulesFile], { stdin: new TextEncoder().encode(input) });
}

const bash = (command: string, rulesFile = rulesPath) =>
  run({ tool_name: "Bash", tool_input: { command }, cwd: dir }, rulesFile).exitCode;
const write = (path: string, tool = "Write") =>
  run({ tool_name: tool, tool_input: { file_path: path }, cwd: dir }).exitCode;

test("allows a command on the allow list", () => {
  expect(bash("ls -la")).toBe(0);
});

test("a `cmd *` rule also covers the bare command, so `| head` and a bare deny both match", () => {
  const file = writeRules({ ...rules, deny: ["git push *"], allow: [...rules.allow, "head *"] });
  expect(bash("ls | head", file)).toBe(0);
  expect(bash("ls | head -5", file)).toBe(0);
  expect(bash("header", file)).toBe(2);
  expect(bash("git push", file)).toBe(2);
});

test("blocks a command that is not on the allow list", () => {
  expect(bash("curl example")).toBe(2);
});

test("deny and ask rules block, even inside a chain", () => {
  expect(bash("rm -rf x")).toBe(2);
  expect(bash("git commit -m x")).toBe(2);
  expect(bash("ls && git commit -m x")).toBe(2);
});

test("every chained segment must be allowed", () => {
  expect(bash("ls && echo hi")).toBe(0);
  expect(bash("ls && curl example")).toBe(2);
  expect(bash("echo $(curl example)")).toBe(2);
  expect(bash("ls `curl example`")).toBe(2);
});

test("an unclosed quote blocks", () => {
  expect(bash("echo 'oops")).toBe(2);
  expect(bash('echo "oops')).toBe(2);
});

test("operators inside quotes do not split", () => {
  expect(bash("echo 'a && b'")).toBe(0);
  expect(bash('echo "a ; b"')).toBe(0);
});

test("force pushes and remote deletes block, plain pushes pass", () => {
  expect(bash("git push origin feature")).toBe(0);
  expect(bash("git push -f origin main")).toBe(2);
  expect(bash("git push -uf origin main")).toBe(2);
  expect(bash("git push origin +main")).toBe(2);
  expect(bash("git push origin :main")).toBe(2);
  expect(bash("git push --force-with-lease origin main")).toBe(2);
  expect(bash("git push --delete origin main")).toBe(2);
});

test("flags that write or run programs block on allowed commands", () => {
  expect(bash("find . -name x")).toBe(0);
  expect(bash("find . -delete")).toBe(2);
  expect(bash("find . -exec rm {} ;")).toBe(2);
  expect(bash("git branch")).toBe(0);
  expect(bash("git branch -D x")).toBe(2);
  expect(bash("git branch --delete x")).toBe(2);
});

test("sed may only print a line range, and uniq takes one file", () => {
  expect(bash("sed -n 1,20p file")).toBe(0);
  expect(bash("sed -i s/a/b/ file")).toBe(2);
  expect(bash("sed s/a/b/ file")).toBe(2);
  expect(bash("uniq in")).toBe(0);
  expect(bash("uniq in out")).toBe(2);
});

test("a path-prefixed command name does not hide a flag check", () => {
  expect(bash("/usr/bin/find . -delete")).toBe(2);
});

test("a star-slash allow rule matches one path word only", () => {
  expect(bash("/x/alphonse/bin/job list")).toBe(0);
  expect(bash("rm -rf ~ x/bin/job x")).toBe(2);
});

test("redirects are checked as writes", () => {
  expect(bash("echo hi > /dev/null")).toBe(0);
  expect(bash("echo hi 2>&1")).toBe(0);
  expect(bash("echo hi > protected/file")).toBe(2);
  expect(bash("echo hi > $HOME/x")).toBe(2);
});

test("write tools respect no_write globs", () => {
  expect(write(join(dir, "ok.txt"))).toBe(0);
  expect(write(join(dir, ".env"))).toBe(2);
  expect(write(join(dir, "protected", "a", "b.txt"), "Edit")).toBe(2);
});

test("a write with no visible target blocks", () => {
  expect(run({ tool_name: "Write", tool_input: {}, cwd: dir }).exitCode).toBe(2);
});

test("OpenCode patch text is read for file names", () => {
  const patchText = `*** Update File: ${join(dir, ".env")}\n`;
  expect(run({ tool_name: "patch", tool_input: { patchText }, cwd: dir }).exitCode).toBe(2);
});

test("a patch that moves a file onto a protected path is blocked", () => {
  const patchText = `*** Update File: ${join(dir, "a.txt")}\n*** Move to: ${join(dir, ".env")}\n`;
  expect(run({ tool_name: "patch", tool_input: { patchText }, cwd: dir }).exitCode).toBe(2);
});

test("write_only confines writes to its globs", () => {
  const confined = writeRules({ ...rules, write_only: [`${dir}/**`] });
  const inside = run(
    { tool_name: "Write", tool_input: { file_path: join(dir, "a") }, cwd: dir },
    confined,
  );
  const outside = run(
    { tool_name: "Write", tool_input: { file_path: "/etc/x" }, cwd: dir },
    confined,
  );
  expect(inside.exitCode).toBe(0);
  expect(outside.exitCode).toBe(2);
});

test("fails closed on a bad event or bad rules", () => {
  expect(run("not json").exitCode).toBe(2);
  expect(run({ tool_name: "Bash" }).exitCode).toBe(2);
  expect(run({ tool_name: "Bash", tool_input: { command: 5 } }).exitCode).toBe(2);
  expect(run({ tool_name: "Bash", tool_input: { command: "ls" }, cwd: 5 }).exitCode).toBe(2);
  expect(bash("ls", writeRules({ deny: [], ask: [], allow: ["ls*"], no_write: [] }))).toBe(2);
  expect(bash("ls", writeRules({ ...rules, deny: "rm" }))).toBe(2);
  expect(bash("ls", "/nonexistent/rules.json")).toBe(2);
});

test("a tool it does not know passes through", () => {
  expect(
    run({ tool_name: "Read", tool_input: { file_path: "/etc/passwd" }, cwd: dir }).exitCode,
  ).toBe(0);
});

test("commits and pushes to main or master block, with a message that says what to do", () => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "guard-repo-")));
  const sh = (c: string) => Bun.spawnSync(["sh", "-c", c], { cwd: repo });
  sh(
    "git init -q -b master && git config user.email a@b && git config user.name a && git commit -q --allow-empty -m x",
  );
  const open = rulesAllowing("git commit*");
  const at = (command: string) =>
    Bun.spawnSync(["bun", guard, open], {
      cwd: repo,
      stdin: new TextEncoder().encode(
        JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: repo }),
      ),
    });
  const onMaster = at("git commit -m x");
  expect(onMaster.exitCode).toBe(2);
  expect(onMaster.stderr.toString()).toContain("feature branch");
  expect(at("git push origin main").exitCode).toBe(2);
  expect(at("git push origin HEAD:master").exitCode).toBe(2);
  expect(at("git push").exitCode).toBe(2);
  expect(at("git push origin feature").exitCode).toBe(0);
  sh("git checkout -q -b feature");
  expect(at("git commit -m x").exitCode).toBe(0);
  expect(at("git push").exitCode).toBe(0);
  expect(at("git push origin main").exitCode).toBe(2);
});

test("a push or commit never reaches a branch under review unless Alphonse made that branch for the user", () => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), "guard-review-")));
  const sh = (c: string) => Bun.spawnSync(["sh", "-c", c], { cwd: repo });
  sh(
    "git init -q -b master && git config user.email a@b && git config user.name a && git commit -q --allow-empty -m x && git checkout -q -b feature/theirs",
  );
  const jobs = join(repo, ".planning", "alphonse", "jobs");
  const put = (id: string, job: object) => {
    sh(`mkdir -p ${join(jobs, id)}`);
    writeFileSync(join(jobs, id, "job.json"), JSON.stringify(job));
  };
  const wt = join(repo, ".worktrees", "rv-1");
  sh(`mkdir -p ${wt}`);
  put("rv-1", { review: { head_ref: "origin/feature/theirs" }, worktree: wt });
  put("rv-2", { review: { head_ref: "origin/feature/mine" }, worktree: "" });
  put("bd-1", { branch: "feature/mine" });
  const open = rulesAllowing("git commit*");
  const at = (command: string, cwd = repo) =>
    Bun.spawnSync(["bun", guard, open], {
      cwd,
      env: { ...process.env, ALPHONSE_ROOT: "" },
      stdin: new TextEncoder().encode(
        JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }),
      ),
    });
  const theirs = at("git push origin feature/theirs");
  expect(theirs.exitCode).toBe(2);
  expect(theirs.stderr.toString()).toContain("under review in job rv-1");
  expect(at("git push").exitCode).toBe(2); // on feature/theirs
  expect(at("git push origin HEAD:feature/theirs").exitCode).toBe(2);
  expect(at("git push --all origin").exitCode).toBe(2);
  expect(at("git commit -m x", wt).exitCode).toBe(2); // inside the review worktree
  expect(at("git push origin feature/mine").exitCode).toBe(0); // a branch Alphonse made for the user
  expect(at("git push origin feature/other").exitCode).toBe(0);
});
