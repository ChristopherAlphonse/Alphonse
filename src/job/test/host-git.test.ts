import { afterEach, expect, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { makeSandboxTmp, sandboxTmpRoot } from "../../lib/sandbox-tmp.ts";
import { answer, inRoot, makeRoot, removeRoot, src, writeConfig } from "../../tick/test/fixture.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

const EXECUTABLE = 0o755;
const IDENTITY = ["-c", "user.name=T", "-c", "user.email=t@e.invalid"];
const sh = (cwd: string, ...args: string[]) =>
  Bun.spawnSync(["git", ...IDENTITY, ...args], { cwd }).stdout.toString();

type Project = { root: string; worktree: string; marker: string };

function project(): Project {
  const root = makeRoot({ git: true });
  roots.push(root);
  writeConfig(root, { harness: "claude", sandbox: { enabled: false } });
  sh(root, "config", "user.name", "T");
  sh(root, "config", "user.email", "t@e.invalid");
  mkdirSync(join(root, ".githooks"));
  hook(root, "pre-commit", "exit 0");
  writeFileSync(join(root, "a.txt"), "a\n");
  writeFileSync(join(root, ".gitignore"), ".planning\n.worktrees\n");
  sh(root, "add", "-A");
  sh(root, "commit", "-qm", "init");
  sh(root, "config", "core.hooksPath", ".githooks");
  const worktree = join(root, ".worktrees", "j1");
  sh(root, "worktree", "add", "-q", "-b", "job", worktree);
  return { root, worktree, marker: join(root, "ran-on-host") };
}

function hook(folder: string, name: string, script: string): void {
  const path = join(folder, ".githooks", name);
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, EXECUTABLE);
}

function hostGit(root: string, args: string[], cwd: string): { code?: number; err?: string } {
  return answer(
    inRoot(
      root,
      `import { git } from ${src("lib/git.ts")};
       try { console.log(JSON.stringify({ code: git(${JSON.stringify(args)}, ${JSON.stringify(cwd)}).code })); }
       catch (error) { console.log(JSON.stringify({ err: error.message })); }`,
    ),
  );
}

const monitor = (marker: string) => `[core]\n\tfsmonitor = touch ${marker}; false\n`;

function agentRepo({ root, marker }: Project): string {
  const folder = join(root, ".worktrees", "evil");
  cpSync(join(root, ".git"), folder, { recursive: true });
  appendFileSync(
    join(folder, "config"),
    `${monitor(marker)}[filter "x"]\n\tclean = touch ${marker}; cat\n`,
  );
  return folder;
}

function useFilter(worktree: string): void {
  writeFileSync(join(worktree, ".gitattributes"), "a.txt filter=x\n");
  appendFileSync(join(worktree, "a.txt"), "more\n");
}

test("a commit does not run a hook the agent wrote in the worktree", () => {
  const { root, worktree, marker } = project();
  hook(worktree, "pre-commit", `touch ${marker}`);
  hostGit(root, ["add", "-A"], worktree);
  expect(hostGit(root, ["commit", "-m", "feat: x"], worktree)).toEqual({ code: 0 });
  expect(existsSync(marker)).toBe(false);
});

test("switching to a job branch does not run a hook the branch carries", () => {
  const { root, worktree, marker } = project();
  hook(worktree, "post-checkout", `touch ${marker}`);
  sh(worktree, "add", "-A");
  sh(worktree, "-c", "core.hooksPath=/dev/null", "commit", "-qm", "x");
  sh(root, "worktree", "remove", "--force", worktree);
  expect(hostGit(root, ["switch", "-q", "job"], root)).toEqual({ code: 0 });
  expect(existsSync(marker)).toBe(false);
});

test("git is not run through a .git link the agent swapped", () => {
  const at = project();
  writeFileSync(join(at.worktree, ".git"), `gitdir: ${agentRepo(at)}\n`);
  const got = hostGit(at.root, ["status", "--porcelain"], at.worktree);
  expect(got.err).toContain("git was not run");
  expect(existsSync(at.marker)).toBe(false);
});

test("git is not run when the worktree's git folder names another repository", () => {
  const at = project();
  writeFileSync(join(at.root, ".git", "worktrees", "j1", "commondir"), `${agentRepo(at)}\n`);
  useFilter(at.worktree);
  expect(hostGit(at.root, ["add", "-A"], at.worktree).err).toContain("git was not run");
  expect(existsSync(at.marker)).toBe(false);
});

test("git is not run when the project's own git folder names another repository", () => {
  const at = project();
  writeFileSync(join(at.root, ".git", "commondir"), `${agentRepo(at)}\n`);
  expect(hostGit(at.root, ["status", "--porcelain"], at.root).err).toContain("git was not run");
  expect(existsSync(at.marker)).toBe(false);
});

test("a worktree config that starts a program is refused", () => {
  const { root, worktree, marker } = project();
  sh(root, "config", "extensions.worktreeConfig", "true");
  writeFileSync(
    join(root, ".git", "worktrees", "j1", "config.worktree"),
    `[filter "x"]\n\tclean = touch ${marker}; cat\n`,
  );
  useFilter(worktree);
  expect(hostGit(root, ["add", "-A"], worktree).err).toContain("filter.x.clean");
  expect(existsSync(marker)).toBe(false);
});

test("a worktree without its .git link is refused, even when it is laid out as a repository", () => {
  const at = project();
  rmSync(join(at.worktree, ".git"));
  cpSync(agentRepo(at), at.worktree, { recursive: true });
  expect(hostGit(at.root, ["status", "--porcelain"], at.worktree).err).toContain(
    "has lost its .git link",
  );
  expect(existsSync(at.marker)).toBe(false);
});

const NESTED_COMMANDS = [
  { args: ["status", "--porcelain"] },
  { args: ["diff", "--name-only", "HEAD"] },
  { args: ["add", "-A"] },
];

test.each(NESTED_COMMANDS)(
  "a nested repository cannot make git $args run its program",
  ({ args }) => {
    const { root, worktree, marker } = project();
    const nested = join(worktree, "sub");
    mkdirSync(nested);
    sh(nested, "init", "-q");
    writeFileSync(join(nested, ".gitattributes"), "z filter=x\n");
    writeFileSync(join(nested, "z"), "z\n");
    sh(nested, "add", "-A");
    sh(nested, "commit", "-qm", "z");
    sh(worktree, "add", "sub");
    sh(worktree, "-c", "core.hooksPath=/dev/null", "commit", "-qm", "sub");
    appendFileSync(
      join(nested, ".git", "config"),
      `${monitor(marker)}[filter "x"]\n\tclean = touch ${marker}; cat\n`,
    );
    writeFileSync(join(nested, "z"), "changed\n");
    hostGit(root, args, worktree);
    expect(existsSync(marker)).toBe(false);
  },
);

test("an untouched worktree still works, with its changes listed", () => {
  const { root, worktree } = project();
  appendFileSync(join(worktree, "a.txt"), "more\n");
  expect(hostGit(root, ["status", "--porcelain"], worktree)).toEqual({ code: 0 });
  expect(hostGit(root, ["add", "-A"], worktree)).toEqual({ code: 0 });
  expect(hostGit(root, ["commit", "-m", "feat: x"], worktree)).toEqual({ code: 0 });
  expect(readFileSync(join(worktree, "a.txt"), "utf8")).toContain("more");
});

function commitHook(root: string, worktree: string): { message?: string; err?: string } {
  return answer(
    inRoot(
      root,
      `import { commitHooks, messageAfter } from ${src("job/repo/hooks.ts")};
       import { runBeforeCommit } from ${src("job/repo/commit-prep.ts")};
       const hooks = commitHooks(${JSON.stringify(worktree)}, "j1", "feat: x");
       try {
         const refused = hooks && runBeforeCommit(hooks.command, ${JSON.stringify(worktree)});
         console.log(JSON.stringify(refused ? { err: refused } : { message: messageAfter(hooks) }));
       } catch (error) { console.log(JSON.stringify({ err: error.message })); }`,
    ),
  );
}

test("the project's commit hooks run before the commit, and may refuse it or edit its message", () => {
  const { root, worktree } = project();
  expect(commitHook(root, worktree)).toEqual({ message: "feat: x" });
  hook(worktree, "commit-msg", 'echo "Refs: ABC-1" >> "$1"');
  expect(commitHook(root, worktree)).toEqual({ message: "feat: x\nRefs: ABC-1" });
  hook(worktree, "pre-commit", "echo lint failed; exit 1");
  expect(commitHook(root, worktree).err).toContain("lint failed");
});

test("a hook cannot swap the message file for a link to another file", () => {
  const { root, worktree } = project();
  hook(worktree, "commit-msg", 'ln -sf /etc/hostname "$1"');
  expect(commitHook(root, worktree).err).toContain("replaced");
});

test("git keeps using the project's repository when the link is swapped after the check", () => {
  const at = project();
  const evil = agentRepo(at);
  const got = answer(
    inRoot(
      at.root,
      `import { writeFileSync } from "node:fs";
       import { hostGitEnv } from ${src("lib/host-git.ts")};
       const worktree = ${JSON.stringify(at.worktree)};
       const env = hostGitEnv(worktree);
       writeFileSync(worktree + "/.git", ${JSON.stringify(`gitdir: ${evil}\n`)});
       const ran = Bun.spawnSync(["git", "symbolic-ref", "HEAD"], { cwd: worktree, env });
       console.log(JSON.stringify({ head: ran.stdout.toString().trim() }));`,
    ),
  );
  expect(got).toEqual({ head: "refs/heads/job" });
  expect(existsSync(at.marker)).toBe(false);
});

test("git is refused outside the sandbox in a repository an agent made in its temp folder", () => {
  const { root } = project();
  const made = join(makeSandboxTmp(root, "claude"), "repo");
  mkdirSync(made);
  sh(made, "init", "-q");
  const got = answer(
    inRoot(
      root,
      `import { gitLinkProblem } from ${src("lib/host-git.ts")};
       console.log(JSON.stringify(gitLinkProblem(${JSON.stringify(made)})));`,
    ),
  );
  rmSync(sandboxTmpRoot(root), { recursive: true, force: true });
  expect(got).toContain("is a folder agents write");
});

test("a hook's packages are installed with a cache the sandbox can write", () => {
  const { root } = project();
  const got = answer(
    inRoot(
      root,
      `import { hookDepsCommand } from ${src("job/repo/hooks.ts")};
       console.log(JSON.stringify(hookDepsCommand("j1").env.BUN_INSTALL_CACHE_DIR));`,
    ),
  );
  expect(got).toBe(join(sandboxTmpRoot(root), "checks", "bun"));
});
