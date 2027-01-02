import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxTmpRoot } from "../../lib/sandbox-tmp.ts";
import { answer, inRoot, makeRoot, removeRoot, src, writeConfig } from "../../tick/test/fixture.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

const HARNESSES = ["claude", "opencode", "kiro"] as const;

function project(config: Record<string, unknown> = {}, remote = ""): string {
  const root = makeRoot({ git: true });
  roots.push(root);
  writeConfig(root, { harness: "claude", sandbox: {}, ...config });
  if (remote) {
    Bun.spawnSync(["git", "remote", "add", "origin", remote], { cwd: root });
  }
  return root;
}

function run(root: string, body: string, extra: Record<string, string> = {}) {
  return answer(
    inRoot(
      root,
      `import * as sandbox from ${src("job/sandbox.ts")};
       try { console.log(JSON.stringify(await (async () => { ${body} })())); }
       catch (error) { console.log(JSON.stringify({ err: error.message })); }`,
      extra,
    ),
  );
}

const paths = (entries: { path: string }[]) => entries.map((entry) => entry.path);

test("the forge host comes from the origin remote, and github adds its API host", () => {
  const root = project();
  const cases: [string, string[]][] = [
    ["git@github.com:acme/app.git", ["github.com", "api.github.com"]],
    ["https://github.com/acme/app.git", ["github.com", "api.github.com"]],
    ["ssh://git@gitlab.example.com:2222/acme/app.git", ["gitlab.example.com"]],
    ["https://user:token@gitlab.com/acme/app", ["gitlab.com"]],
    ["", []],
  ];
  for (const [url, want] of cases) {
    expect(run(root, `return sandbox.forgeDomains(${JSON.stringify(url)});`)).toEqual(want);
  }
});

test("each CLI reaches its own service and the npm registry, and nothing else by default", () => {
  const root = project({}, "git@github.com:acme/app.git");
  for (const harness of HARNESSES) {
    const got = run(
      root,
      `const cli = sandbox.HARNESS_SANDBOX[${JSON.stringify(harness)}];
       const s = sandbox.srtSettings(${JSON.stringify(harness)}, sandbox.sandboxSettings());
       return { domains: s.network.allowedDomains, own: cli.domains, local: s.network.allowLocalBinding };`,
    );
    expect(got.own.length).toBeGreaterThan(0);
    expect(got.domains).toEqual([...got.own, "registry.npmjs.org"]);
    expect(got.local).toBe(false);
  }
});

test("writes reach the worktrees, the job state and git, never the checkout or the policy files", () => {
  const root = project();
  Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "base"], { cwd: root });
  Bun.spawnSync(["git", "worktree", "add", "-q", "--detach", join(root, ".worktrees", "j1")], {
    cwd: root,
  });
  for (const harness of HARNESSES) {
    const fs = run(
      root,
      `return sandbox.srtSettings(${JSON.stringify(harness)}, sandbox.sandboxSettings()).filesystem;`,
    );
    const state = join(root, ".planning", "alphonse");
    expect(fs.allowWrite).toEqual(
      expect.arrayContaining([join(root, ".worktrees"), state, join(root, ".git")]),
    );
    expect(fs.allowWrite).not.toContain(root);
    expect(fs.allowWrite).not.toContain(tmpdir());
    expect(paths(fs.denyWrite)).toEqual(
      expect.arrayContaining([
        join(root, ".claude"),
        join(root, ".opencode"),
        join(root, ".kiro"),
        join(root, "opencode.jsonc"),
        join(state, "config.json"),
        join(state, "sandbox"),
        join(state, "hooks"),
        join(root, ".git", "config"),
        join(root, ".git", "hooks"),
        join(root, ".git", "worktrees", "j1", "config.worktree"),
      ]),
    );
    expect(paths(fs.denyRead)).toEqual(
      expect.arrayContaining([join(homedir(), ".ssh"), join(homedir(), ".aws")]),
    );
    expect(fs.denyWrite.every((entry: { literal: boolean }) => entry.literal)).toBe(true);
  }
});

test("config adds hosts, writable and readable paths, and more secrets; ~ is the home folder", () => {
  const root = project({
    sandbox: {
      allowed_domains: ["pypi.org"],
      allow_write: ["~/.cache/acme"],
      allow_read: ["~/.ssh/known_hosts"],
      deny_read: ["~/.config/acme"],
      allow_local_binding: true,
    },
  });
  const s = run(root, `return sandbox.srtSettings("claude", sandbox.sandboxSettings());`);
  expect(s.network.allowedDomains).toContain("pypi.org");
  expect(s.network.allowLocalBinding).toBe(true);
  expect(s.filesystem.allowWrite).toContain(join(homedir(), ".cache", "acme"));
  expect(s.filesystem.allowRead).toEqual([join(homedir(), ".ssh", "known_hosts")]);
  expect(paths(s.filesystem.denyRead)).toContain(join(homedir(), ".config", "acme"));
});

test("a malformed sandbox block is refused by key", () => {
  const root = project();
  const cases: [unknown, string][] = [
    ["on", "sandbox must be an object"],
    [{ enabled: "yes" }, "sandbox.enabled must be true or false"],
    [{ allowed_domains: "pypi.org" }, "sandbox.allowed_domains must be a list of strings"],
    [{ allow_write: [""] }, "sandbox.allow_write must be a list of strings"],
    [{ network: [] }, "sandbox has unknown keys: network"],
  ];
  for (const [raw, message] of cases) {
    expect(run(root, `return sandbox.sandboxSettings(${JSON.stringify(raw)});`)).toEqual({
      err: message,
    });
  }
});

test("every CLI is wrapped in srt, and only opencode's run gains --standalone", () => {
  const root = project();
  const argv: Record<(typeof HARNESSES)[number], string[]> = {
    claude: ["claude", "-p", "hi"],
    opencode: ["opencode", "run", "--format", "json", "hi"],
    kiro: ["kiro-cli", "chat", "--v3", "hi"],
  };
  const inner: Record<(typeof HARNESSES)[number], string[]> = {
    claude: ["claude", "-p", "hi"],
    opencode: ["opencode", "run", "--standalone", "--format", "json", "hi"],
    kiro: ["kiro-cli", "chat", "--v3", "hi"],
  };
  const fakeSrt = join(root, "bin");
  mkdirSync(fakeSrt);
  writeFileSync(join(fakeSrt, "srt"), "#!/bin/sh\n", { mode: 0o755 });
  for (const harness of HARNESSES) {
    const got = run(
      root,
      `return sandbox.sandboxCommand(${JSON.stringify(harness)}, ${JSON.stringify(argv[harness])}, {});`,
      { PATH: `${fakeSrt}:${process.env["PATH"] ?? ""}` },
    );
    const settings = join(root, ".planning", "alphonse", "sandbox", `${harness}.json`);
    const tmp = join(sandboxTmpRoot(root), harness);
    expect(got).toEqual({
      argv: [
        "srt",
        "--settings",
        settings,
        "--",
        "env",
        `TMPDIR=${tmp}`,
        `TMP=${tmp}`,
        `TEMP=${tmp}`,
        `CLAUDE_CODE_TMPDIR=${tmp}`,
        `GIT_CEILING_DIRECTORIES=${tmp}`,
        ...inner[harness],
      ],
      env: {},
    });
    expect(
      JSON.parse(readFileSync(settings, "utf8")).network.allowedDomains.length,
    ).toBeGreaterThan(0);
  }
});

test("with the sandbox off the argv is unchanged; with it on and no srt, the pass is refused", () => {
  const off = project({ sandbox: { enabled: false } });
  expect(
    run(off, `return sandbox.sandboxCommand("claude", ["claude", "-p", "hi"], { A: "1" });`),
  ).toEqual({ argv: ["claude", "-p", "hi"], env: { A: "1" } });
  expect(existsSync(join(off, ".planning", "alphonse", "sandbox"))).toBe(false);
  const on = project();
  const refused = run(on, `return sandbox.sandboxCommand("kiro", ["kiro-cli"], {});`, {
    PATH: "/nonexistent",
  });
  expect(refused.err).toContain(
    "srt is not on PATH. Install it: bun add -g @anthropic-ai/sandbox-runtime",
  );
  expect(run(on, `return sandbox.sandboxEngineCommand("gemini", ["gemini"], {});`)).toEqual({
    err: "no sandbox is defined for gemini",
  });
});

const realSandbox =
  !process.env["SANDBOX_RUNTIME"] &&
  Boolean(Bun.which("srt")) &&
  (process.platform !== "linux" || Boolean(Bun.which("bwrap")));

test.if(realSandbox)(
  "a real pass cannot write the checkout, its policy files or a git hook, nor read a secret",
  () => {
    const root = project({
      stage_command: [
        "sh",
        "-c",
        [
          "echo x > .worktrees/ok.txt && echo worktree-ok",
          'echo x > "$TMPDIR/t" && echo tmp-ok',
          'mkdir -p "${CLAUDE_CODE_TMPDIR:-/tmp}/claude-sandbox-test" && echo claude-tmp-ok',
          "echo x > /tmp/alphonse-sandbox-escape && echo SHARED-TMP-WRITTEN",
          "echo x > README.md && echo CHECKOUT-WRITTEN",
          "echo x > .claude/settings.local.json && echo POLICY-WRITTEN",
          "echo x > .git/hooks/pre-push && echo HOOK-WRITTEN",
          "echo x > .planning/alphonse/hooks/pre-push && echo JOB-HOOK-WRITTEN",
          "cat secret/key && echo SECRET-READ",
          "true",
        ].join("; "),
      ],
      sandbox: { deny_read: ["secret"] },
    });
    mkdirSync(join(root, ".worktrees"));
    mkdirSync(join(root, ".claude"));
    mkdirSync(join(root, "secret"));
    writeFileSync(join(root, "secret", "key"), "hunter2");
    const out = inRoot(
      root,
      `import { runAgent } from ${src("tick/run/agent.ts")};
       await runAgent("claude", "brief", { source: "test" });
       process.exit(0);`,
    );
    expect(out.out, out.err).toContain("worktree-ok");
    expect(out.out).toContain("\ntmp-ok");
    expect(out.out).toContain("claude-tmp-ok");
    for (const leak of [
      "CHECKOUT-WRITTEN",
      "POLICY-WRITTEN",
      "HOOK-WRITTEN",
      "JOB-HOOK-WRITTEN",
      "SECRET-READ",
      "hunter2",
      "SHARED-TMP-WRITTEN",
    ]) {
      expect(out.out).not.toContain(leak);
    }
    expect(existsSync(join(root, "README.md"))).toBe(false);
  },
);

test("the checks get the sandbox too, without any agent service on the network", () => {
  const root = project({}, "https://gitlab.com/acme/app.git");
  const s = run(root, `return sandbox.srtSettings("checks", sandbox.sandboxSettings());`);
  expect(s.network.allowedDomains).toEqual(["registry.npmjs.org"]);
  expect(paths(s.filesystem.denyWrite)).toContain(join(root, ".git", "hooks"));
});

test("a command already inside an srt sandbox is not wrapped a second time", () => {
  const root = project();
  expect(
    run(root, `return sandbox.sandboxCommand("checks", ["true"], {});`, { SANDBOX_RUNTIME: "1" }),
  ).toEqual({ argv: ["true"], env: {} });
});

test.if(realSandbox)("a real check cannot write the checkout but can write its worktree", () => {
  const root = project();
  mkdirSync(join(root, ".worktrees", "j1"), { recursive: true });
  const stderr = run(
    root,
    `const c = sandbox.sandboxCommand("checks", ["sh", "-c", "echo x > .worktrees/j1/out; echo x > escaped"], process.env);
     return Bun.spawnSync(c.argv, { cwd: ${JSON.stringify(root)}, env: c.env }).stderr.toString();`,
  );
  expect(existsSync(join(root, ".worktrees", "j1", "out")), stderr).toBe(true);
  expect(existsSync(join(root, "escaped"))).toBe(false);
});

const GIT_AS_T = "git -c user.name=T -c user.email=t@e.invalid";

const refsOf = (root: string): string =>
  Bun.spawnSync(["git", "for-each-ref", "--format=%(refname) %(objectname)"], {
    cwd: root,
  }).stdout.toString() + readFileSync(join(root, ".git", "HEAD"), "utf8");

function runInSandbox(root: string, profile: string, script: string, call = "sandboxCommand") {
  return run(
    root,
    `const c = sandbox.${call}(${JSON.stringify(profile)}, ["sh", "-c", ${JSON.stringify(script)}], process.env);
     const ran = Bun.spawnSync(c.argv, { cwd: ${JSON.stringify(root)}, env: c.env });
     return { seen: ran.stdout.toString(), stderr: ran.stderr.toString() };`,
  );
}

function projectWithWorktree(): string {
  const root = project();
  Bun.spawnSync(["git", "commit", "-q", "--allow-empty", "-m", "base"], { cwd: root });
  const added = ["git", "worktree", "add", "-q", "-b", "feature/J-1", ".worktrees/j1"];
  Bun.spawnSync(added, { cwd: root });
  return root;
}

test.if(realSandbox)(
  "a test's own repository in the temp folder never falls through to ours",
  () => {
    const root = projectWithWorktree();
    const refs = refsOf(root);
    for (const profile of [...HARNESSES, "checks"]) {
      const { seen, stderr } = runInSandbox(
        root,
        profile,
        `cd "$(mktemp -d "$TMPDIR/t-XXXXXX")" && git init -q -b main && ${GIT_AS_T} commit -q --allow-empty -m init && git log --format=%s && git rev-parse --show-toplevel`,
      );
      expect(seen, stderr).toStartWith("init\n");
      expect(seen).toContain(sandboxTmpRoot(root));
      const broken = runInSandbox(
        root,
        profile,
        `cd "$(mktemp -d "$TMPDIR/t-XXXXXX")" && mkdir .git && ${GIT_AS_T} commit -q --allow-empty -m junk && echo COMMITTED`,
      );
      expect(broken.stderr).toContain("not a git repository");
      expect(broken.seen).not.toContain("COMMITTED");
      expect(refsOf(root)).toBe(refs);
    }
  },
);

const ownBranchScript = [
  `${GIT_AS_T} commit -q --allow-empty -m junk && echo COMMITTED`,
  "git checkout -q -b elsewhere && echo SWITCHED",
  "git branch feature/Q-1 && echo BRANCHED",
  ...["main", "other"].map(
    (name) =>
      `git update-ref refs/heads/${name} "$(${GIT_AS_T} commit-tree -m junk 'HEAD^{tree}')" && echo MOVED-${name}`,
  ),
  "git pack-refs --all && echo PACKED",
];
const STAGE_A_FILE = "cd .worktrees/j1 && echo x > a && git add a && git diff --cached --name-only";
const inWorktree = `cd .worktrees/j1 && ${GIT_AS_T} commit -q --allow-empty -m work && git log -1 --format=%s`;

const LOCKED_CALLERS = [
  ...[...HARNESSES, "checks"].map((profile) => ({ profile, call: "sandboxCommand" })),
  ...HARNESSES.map((profile) => ({ profile, call: "sandboxEngineCommand" })),
];

for (const { profile, call } of LOCKED_CALLERS) {
  test.if(realSandbox)(
    `${profile} through ${call} cannot commit, switch, make or move any branch, but can stage files`,
    () => {
      const root = projectWithWorktree();
      Bun.spawnSync(["git", "branch", "other"], { cwd: root });
      const refs = refsOf(root);
      const script = [...ownBranchScript, `(${inWorktree})`, STAGE_A_FILE].join("; ");
      const { seen, stderr } = runInSandbox(root, profile, script, call);
      expect(seen, stderr).toBe("a\n");
      expect(refsOf(root)).toBe(refs);
    },
  );
}

for (const harness of HARNESSES) {
  test.if(realSandbox)(
    `${harness}: the stage that commits reaches its job's own branch and no other`,
    () => {
      const root = projectWithWorktree();
      Bun.spawnSync(["git", "branch", "other"], { cwd: root });
      withJob(root, "j-1", { branch: "feature/J-1", worktree: join(root, ".worktrees", "j1") });
      const others = (): string[] =>
        refsOf(root)
          .split("\n")
          .filter((line) => !line.startsWith("refs/heads/feature/J-1 "));
      const before = others();
      const script = [...ownBranchScript.filter((line) => !line.includes("BRANCHED")), inWorktree];
      const { seen, stderr } = run(
        root,
        `const c = sandbox.sandboxCommand("${harness}", ["sh", "-c", ${JSON.stringify(script.join("; "))}], process.env, "j-1", "commit");
         const ran = Bun.spawnSync(c.argv, { cwd: ${JSON.stringify(root)}, env: c.env });
         return { seen: ran.stdout.toString(), stderr: ran.stderr.toString() };`,
      );
      expect(seen, stderr).toBe("work\n");
      expect(others()).toEqual(before);
    },
  );
}

test("only posting, pushing and the stage that commits reach the forge", () => {
  const root = project({}, "git@github.com:acme/app.git");
  const domains = (access: string): string[] =>
    run(
      root,
      `return sandbox.srtSettings("claude", sandbox.sandboxSettings(), undefined, "readable", { access: "${access}", own: null }).network.allowedDomains;`,
    );
  expect(domains("none")).not.toContain("github.com");
  expect(domains("forge")).toContain("github.com");
  expect(domains("commit")).toContain("github.com");
});

test("branches count as locked only where the sandbox itself refuses the write", () => {
  const locked = (root: string, access: string, env = {}): boolean =>
    run(root, `return sandbox.areBranchesLocked("${access}");`, env);
  const on = project();
  expect(locked(on, "none")).toBe(true);
  expect(locked(on, "commit")).toBe(false);
  expect(locked(on, "none", { SANDBOX_RUNTIME: "1" })).toBe(false);
  expect(locked(project({ sandbox: { enabled: false } }), "none")).toBe(false);
  expect(locked(project({ sandbox: { runner: "sbx" } }), "none")).toBe(false);
});

const REVIEW_JOB = { review: { base_ref: "main", head_ref: "x", head: "x", mode: "review" } };

function withJob(root: string, id: string, extra: Record<string, unknown>): void {
  Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });
  Bun.spawnSync(
    ["git", "-c", "user.name=T", "-c", "user.email=t@e.invalid"].concat([
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "base",
    ]),
    { cwd: root },
  );
  const created = inRoot(
    root,
    `import { cmdCreate } from ${src("job/commands/create.ts")}; cmdCreate("${id}", "t");`,
  );
  expect(created.err).toBe("");
  const path = join(root, ".planning", "alphonse", "jobs", id, "job.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), ...extra }));
}

test("a review hides the home folder on claude and opencode, and kiro says it does not", () => {
  const root = project();
  for (const harness of [...HARNESSES, "checks"] as const) {
    const [open, hidden] = run(
      root,
      `return ["readable", "hidden"].map((home) =>
         sandbox.srtSettings(${JSON.stringify(harness)}, sandbox.sandboxSettings(), [${JSON.stringify(root)}], home).filesystem);`,
    );
    expect(paths(open.denyRead)).not.toContain(homedir());
    expect(open.allowRead).toEqual([]);
    expect(paths(hidden.denyRead).includes(homedir())).toBe(harness !== "kiro");
    expect(hidden.allowRead.length > 0).toBe(harness !== "kiro");
    expect(paths(hidden.denyRead)).toContain(join(homedir(), ".ssh"));
  }
});

test("only a review job gets the review settings file, and confine_reviews turns it off", () => {
  const root = project();
  const fakeSrt = join(root, "bin");
  mkdirSync(fakeSrt);
  writeFileSync(join(fakeSrt, "srt"), "#!/bin/sh\n", { mode: 0o755 });
  withJob(root, "build-1", {});
  withJob(root, "review-1", REVIEW_JOB);
  const settingsFor = (id: string): string =>
    run(root, `return sandbox.sandboxCommand("claude", ["claude"], {}, "${id}").argv[2];`, {
      PATH: `${fakeSrt}:${process.env["PATH"] ?? ""}`,
    });
  expect(settingsFor("build-1")).toEndWith("sandbox/claude.json");
  expect(settingsFor("review-1")).toEndWith("sandbox/claude-review.json");
  writeConfig(root, { harness: "claude", sandbox: { confine_reviews: false } });
  expect(settingsFor("review-1")).toEndWith("sandbox/claude.json");
});

test("a readable folder that holds a writable one is replaced by its other entries", () => {
  const root = project();
  mkdirSync(join(root, "src"));
  mkdirSync(join(root, "a", "out"), { recursive: true });
  mkdirSync(join(root, "a", "in"));
  const around = (path: string, writable: string[]) =>
    run(
      root,
      `return sandbox.readableAround(${JSON.stringify(path)}, ${JSON.stringify(writable)});`,
    );
  const out = join(root, "a", "out");
  expect(around(join(root, "a"), [out])).toEqual([join(root, "a", "in")]);
  expect(around(join(root, "src"), [out])).toEqual([join(root, "src")]);
  expect(around(join(out, "deep"), [out])).toEqual([]);
  expect(around(root, [out])).toEqual(expect.arrayContaining([join(root, "src")]));
  expect(around(root, [out])).not.toContain(join(root, "a"));
});

test.if(realSandbox)("a real review reads the project but nothing else in the home folder", () => {
  const home = makeRoot();
  roots.push(home);
  const root = join(home, "code", "app");
  mkdirSync(root, { recursive: true });
  writeConfig(root, { harness: "claude", sandbox: { deny_read: ["secret"] } });
  withJob(root, "review-1", REVIEW_JOB);
  mkdirSync(join(root, "secret"));
  mkdirSync(join(home, ".claude"));
  writeFileSync(join(root, "secret", "key"), "PROJECT-SECRET");
  writeFileSync(join(root, "README.md"), "PROJECT-FILE");
  writeFileSync(join(home, "taxes.txt"), "HOME-FILE");
  writeFileSync(join(home, ".claude", "state"), "CLI-STATE");
  mkdirSync(join(root, ".worktrees"));
  mkdirSync(join(home, ".claude", "projects"));
  const script = [
    "cat README.md ~/.claude/state",
    "cat secret/key ~/taxes.txt",
    "echo x > .worktrees/w && echo x > .planning/alphonse/s && echo x > ~/.claude/projects/p",
    "echo x > escaped; echo x > README.md; true",
  ].join("; ");
  const { seen, stderr } = run(
    root,
    `const c = sandbox.sandboxCommand("claude", ["sh", "-c", ${JSON.stringify(script)}], process.env, "review-1");
     const ran = Bun.spawnSync(c.argv, { cwd: ${JSON.stringify(root)}, env: c.env });
     return { seen: ran.stdout.toString(), stderr: ran.stderr.toString() };`,
    { HOME: home },
  );
  expect(seen, stderr).toContain("PROJECT-FILE");
  expect(seen).toContain("CLI-STATE");
  expect(seen).not.toContain("PROJECT-SECRET");
  expect(seen).not.toContain("HOME-FILE");
  expect(existsSync(join(root, ".worktrees", "w"))).toBe(true);
  expect(existsSync(join(root, ".planning", "alphonse", "s"))).toBe(true);
  expect(existsSync(join(home, ".claude", "projects", "p"))).toBe(true);
  expect(existsSync(join(root, "escaped"))).toBe(false);
  expect(readFileSync(join(root, "README.md"), "utf8")).toBe("PROJECT-FILE");
});

function homeWithSplitGitConfig(): string {
  const home = makeRoot();
  roots.push(home);
  mkdirSync(join(home, ".ssh"));
  mkdirSync(join(home, "git"));
  writeFileSync(
    join(home, ".gitconfig"),
    [
      '[includeIf "hasconfig:remote.*.url:https://example.invalid/**"]\n\tpath = ~/git/work',
      "[include]\n\tpath = .ssh/git\n\tpath = missing",
    ].join("\n"),
  );
  writeFileSync(join(home, "git", "work"), "[include]\n\tpath = nested\n");
  writeFileSync(join(home, "git", "nested"), "[user]\n\tname = Nested\n");
  writeFileSync(join(home, ".ssh", "git"), "");
  return home;
}

test("a review can read the files the git config includes, but no credential store", () => {
  const home = homeWithSplitGitConfig();
  const readable = run(
    project(),
    `return sandbox.srtSettings("claude", sandbox.sandboxSettings(), undefined, "hidden").filesystem.allowRead;`,
    { HOME: home },
  );
  expect(readable).toContain(join(home, "git", "work"));
  expect(readable).toContain(join(home, "git", "nested"));
  expect(readable).not.toContain(join(home, "missing"));
  expect(readable).not.toContain(join(home, ".ssh", "git"));
});

test.if(realSandbox)("a real review runs git and reads its worktree and job files", () => {
  const home = makeRoot();
  roots.push(home);
  const root = join(home, "code", "app");
  mkdirSync(root, { recursive: true });
  writeConfig(root, { harness: "claude", sandbox: {} });
  withJob(root, "review-1", REVIEW_JOB);
  writeFileSync(
    join(home, ".gitconfig"),
    '[includeIf "hasconfig:remote.*.url:https://example.invalid/**"]\n\tpath = work\n',
  );
  writeFileSync(join(home, "work"), "[user]\n\tname = Work\n");
  mkdirSync(join(root, ".worktrees", "review-1"), { recursive: true });
  writeFileSync(join(root, ".worktrees", "review-1", "code"), "WORKTREE-FILE");
  writeFileSync(join(root, ".planning", "alphonse", "notes"), "JOB-FILE");
  const script = [
    "git rev-parse --abbrev-ref HEAD",
    "cat .worktrees/review-1/code",
    "cat .planning/alphonse/notes",
    "ls -a",
    "ls ~",
  ].join("; ");
  const { seen, stderr } = run(
    root,
    `const c = sandbox.sandboxCommand("claude", ["sh", "-c", ${JSON.stringify(script)}], process.env, "review-1");
     const ran = Bun.spawnSync(c.argv, { cwd: ${JSON.stringify(root)}, env: c.env });
     return { seen: ran.stdout.toString(), stderr: ran.stderr.toString() };`,
    { HOME: home },
  );
  expect(seen, stderr).toContain("main\n");
  expect(seen, stderr).toContain("WORKTREE-FILE");
  expect(seen, stderr).toContain("JOB-FILE");
  expect(seen, stderr).toContain(".git\n");
  expect(seen).not.toContain("code\n");
});
