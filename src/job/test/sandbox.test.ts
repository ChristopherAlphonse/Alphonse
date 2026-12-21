import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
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

test("each CLI reaches its own service, the forge and the npm registry, and nothing else by default", () => {
  const root = project({}, "git@github.com:acme/app.git");
  for (const harness of HARNESSES) {
    const got = run(
      root,
      `const cli = sandbox.HARNESS_SANDBOX[${JSON.stringify(harness)}];
       const s = sandbox.srtSettings(${JSON.stringify(harness)}, sandbox.sandboxSettings());
       return { domains: s.network.allowedDomains, own: cli.domains, local: s.network.allowLocalBinding };`,
    );
    expect(got.own.length).toBeGreaterThan(0);
    expect(got.domains).toEqual([...got.own, "registry.npmjs.org", "github.com", "api.github.com"]);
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
    const tmp = join(root, ".planning", "alphonse", "tmp", harness);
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
  Boolean(Bun.which("srt")) && (process.platform !== "linux" || Boolean(Bun.which("bwrap")));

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
    expect(out.out).toContain("worktree-ok");
    expect(out.out).toContain("tmp-ok");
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
  expect(s.network.allowedDomains).toEqual(["registry.npmjs.org", "gitlab.com"]);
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
  const got = run(
    root,
    `const c = sandbox.sandboxCommand("checks", ["sh", "-c", "echo x > .worktrees/j1/out; echo x > escaped"], process.env);
     Bun.spawnSync(c.argv, { cwd: ${JSON.stringify(root)}, env: c.env });
     return null;`,
  );
  expect(got).toBeNull();
  expect(existsSync(join(root, ".worktrees", "j1", "out"))).toBe(true);
  expect(existsSync(join(root, "escaped"))).toBe(false);
});
