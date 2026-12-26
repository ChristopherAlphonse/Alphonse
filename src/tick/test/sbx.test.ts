import { afterEach, expect, test } from "bun:test";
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
import { answer, inRoot, makeRoot, removeRoot, src, tick, writeConfig } from "./fixture.ts";

const EXECUTABLE = 0o755;
const BLOCKED = 2;
const cleanup: string[] = [];
afterEach(() => {
  for (const path of cleanup.splice(0)) {
    removeRoot(path);
  }
});

const canNest =
  Boolean(Bun.which("bwrap")) &&
  Bun.spawnSync(["bwrap", "--unshare-user", "--unshare-net", "--ro-bind", "/", "/", "true"])
    .exitCode === 0;

type Machine = { root: string; home: string; sbx: string; env: Record<string, string> };

function script(path: string, text: string): void {
  writeFileSync(path, text);
  chmodSync(path, EXECUTABLE);
}

function machine(sandbox: Record<string, unknown> = {}): Machine {
  const root = makeRoot({ git: true });
  const home = mkdtempSync(join(tmpdir(), "alphonse-home-"));
  const sbx = mkdtempSync(join(tmpdir(), "alphonse-sbx-"));
  const bin = mkdtempSync(join(tmpdir(), "alphonse-sbx-bin-"));
  cleanup.push(root, home, sbx, bin);
  writeConfig(root, { harness: "claude", sandbox });
  writeFileSync(join(root, "a.txt"), "a\n");
  for (const args of [
    ["add", "a.txt"],
    ["commit", "-qm", "init"],
  ]) {
    Bun.spawnSync(["git", ...args], { cwd: root });
  }
  mkdirSync(join(home, ".ssh"));
  writeFileSync(join(home, ".zshrc"), "export PATH\n");
  mkdirSync(join(sbx, "bin"));
  script(
    join(bin, "sbx"),
    `#!/bin/sh\nexec ${process.execPath} ${join(import.meta.dir, "fake-sbx.ts")} "$@"\n`,
  );
  script(join(bin, "claude"), "#!/bin/sh\necho RAN ON THE COMPUTER\n");
  script(
    join(sbx, "bin", "claude"),
    `#!/bin/sh\necho x > "$ALPHONSE_ROOT/.worktrees/from-agent"\necho x > "$ALPHONSE_ROOT/escaped"\necho '{"type":"result","result":"ran in the sandbox"}'\n`,
  );
  const env = {
    HOME: home,
    PATH: `${bin}:${process.env["PATH"] ?? ""}`,
    FAKE_SBX_DIR: sbx,
    SSH_AUTH_SOCK: "/tmp/agent.sock",
  };
  return { root, home, sbx, env };
}

const calls = ({ sbx }: Machine): string => {
  const log = join(sbx, "calls.log");
  return existsSync(log) ? readFileSync(log, "utf8") : "";
};
const configOf = ({ root }: Machine) =>
  JSON.parse(readFileSync(join(root, ".planning", "alphonse", "config.json"), "utf8"));

test("with the sbx runner and no sandbox made, nothing runs on the computer instead", () => {
  const at = machine({ runner: "sbx" });
  const got = answer(
    inRoot(
      at.root,
      `import { sandboxCommand } from ${src("job/sandbox.ts")};
       try { console.log(JSON.stringify(sandboxCommand("claude", ["claude", "-p", "hi"], process.env))); }
       catch (error) { console.log(JSON.stringify({ err: error.message, code: error.code })); }`,
      at.env,
    ),
  );
  expect(got.err).toContain("bin/tick sandbox");
  expect(got.code).toBe(BLOCKED);
});

test("an unknown runner is refused", () => {
  const { root } = machine({ runner: "docker" });
  const got = inRoot(
    root,
    `import { sandboxSettings } from ${src("job/sandbox.ts")}; sandboxSettings();`,
  );
  expect(got.err).toContain("sandbox.runner must be one of: srt, sbx");
});

test.skipIf(!canNest)("tick sandbox makes both sandboxes, checks them and turns sbx on", () => {
  const at = machine({ allowed_domains: ["pypi.org"] });
  const made = tick(at.root, ["sandbox", "claude"], at.env);
  expect(made.err).toBe("");
  expect(made.code).toBe(0);
  expect(made.out).toContain("both sandboxes hold");
  expect(made.out).toContain("/login");
  expect(configOf(at).sandbox).toEqual({ allowed_domains: ["pypi.org"], runner: "sbx" });
  expect(calls(at)).toContain("api.anthropic.com,registry.npmjs.org,pypi.org");
  expect(calls(at)).not.toContain("ssh agent forwarded");
  expect(Bun.spawnSync(["git", "status", "--porcelain"], { cwd: at.root }).stdout.toString()).toBe(
    "?? .planning/\n",
  );

  rmSync(join(at.sbx, "calls.log"));
  const again = tick(at.root, ["sandbox", "claude"], at.env);
  expect(again.code).toBe(0);
  expect(calls(at)).not.toContain('"create"');
  expect(tick(at.root, ["doctor", "claude"], at.env).out).toContain("ok    agent sandbox");
});

test.skipIf(!canNest).each([
  { leak: "writes", finding: "it can create" },
  { leak: "home", finding: "it can see" },
])("a sandbox that leaks $leak is reported and never turned on", ({ leak, finding }) => {
  const at = machine();
  const got = tick(at.root, ["sandbox", "claude"], { ...at.env, FAKE_SBX_LEAK: leak });
  expect(got.code).toBe(BLOCKED);
  expect(got.err).toContain(finding);
  expect(configOf(at).sandbox).toEqual({});
  expect(existsSync(join(at.root, "alphonse-sandbox-check"))).toBe(false);
});

test.skipIf(!canNest)(
  "a pass runs in the sandbox, cannot write the checkout, and is stopped",
  () => {
    const at = machine();
    expect(tick(at.root, ["sandbox", "claude"], at.env).code).toBe(0);
    const ran = inRoot(
      at.root,
      `import { runAgent } from ${src("tick/run/agent.ts")};
     process.exit(await runAgent("claude", "hi", { source: "probe" }));`,
      { ...at.env, ALPHONSE_HUMAN_KEY: "secret" },
    );
    expect(ran.out).toContain("ran in the sandbox");
    expect(ran.out).not.toContain("RAN ON THE COMPUTER");
    expect(existsSync(join(at.root, ".worktrees", "from-agent"))).toBe(true);
    expect(existsSync(join(at.root, "escaped"))).toBe(false);
    expect(calls(at)).not.toContain("secret");
    expect(calls(at).trim().split("\n").at(-1)).toContain('"stop"');
  },
);

test.skipIf(!canNest)("a check runs in the job's worktree, and git and job work there", () => {
  const at = machine();
  expect(tick(at.root, ["sandbox", "claude"], at.env).code).toBe(0);
  const worktree = join(at.root, ".worktrees", "j1");
  Bun.spawnSync(["git", "worktree", "add", "-q", "-b", "job", worktree], { cwd: at.root });
  const job = join(import.meta.dir, "..", "..", "..", "bin", "job.ts");
  const check = [
    "echo b >> a.txt && git add -A",
    "git -c user.name=T -c user.email=t@e.invalid commit -qm x && git log --oneline | wc -l",
    `bun ${job} queue && echo queue-ok`,
    "git config core.hooksPath /tmp/x || echo config-locked",
    "echo x > ../../.git/commondir || echo git-locked",
  ].join("\n");
  const got = inRoot(
    at.root,
    `import { sbxCommand } from ${src("job/sbx.ts")};
     import { ROOT } from ${src("job/state.ts")};
     const run = { profile: "checks", argv: ["/bin/sh", "-c", ${JSON.stringify(check)}], env: process.env, tmp: ROOT + "/.planning/alphonse/tmp/checks", repo: ROOT };
     const { argv, env } = sbxCommand(run, ${JSON.stringify(worktree)});
     const ran = Bun.spawnSync(argv, { env });
     console.log(ran.stdout.toString() + ran.stderr.toString());`,
    at.env,
  );
  for (const line of ["2", "queue-ok", "config-locked", "git-locked"]) {
    expect(got.out).toContain(line);
  }
});
