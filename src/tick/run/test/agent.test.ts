import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { shquote } from "../../../lib/value.ts";
import {
  answer,
  fakeCli,
  inRoot,
  makeRoot,
  pathWith,
  removeRoot,
  sh,
  src,
  writeConfig,
} from "../../test/fixture.ts";

const IS_WINDOWS = process.platform === "win32";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

type Outcome = { code: number } | { err: string };

function agent(
  config: Record<string, unknown>,
  harness = "claude",
  brief = "the brief",
  prepare?: (root: string) => void,
  { inherited = {}, tier }: { inherited?: Record<string, string>; tier?: string } = {},
): { root: string; outcome: Outcome } {
  const root = makeRoot();
  roots.push(root);
  writeConfig(root, { harness, sandbox: { enabled: false }, ...config });
  prepare?.(root);
  const run = inRoot(
    root,
    `import { runAgent } from ${src("tick/run/agent.ts")};
     try { console.log(JSON.stringify({ code: await runAgent(${JSON.stringify(harness)}, process.env.BRIEF, { source: "test" }, undefined, ${JSON.stringify({ tier })}) })); }
     catch (error) { console.log(JSON.stringify({ err: error.message })); }
     process.exit(0); // the stop grace timer would otherwise keep the process alive for 5 more seconds`,
    { BRIEF: brief, ...inherited },
  );
  return { root, outcome: answer(run) };
}

const auditText = (root: string) =>
  readFileSync(join(root, ".planning", "alphonse", "audit.log"), "utf8");

test("runAgent returns the exit code of the command", () => {
  expect(agent({ stage_command: sh("exit 0") }).outcome).toEqual({ code: 0 });
  expect(agent({ stage_command: sh("exit 3") }).outcome).toEqual({ code: 3 });
});

test.skipIf(IS_WINDOWS)("a command killed by a signal reports the negated signal number", () => {
  expect(agent({ stage_command: sh("kill -9 $$") }).outcome).toEqual({ code: -9 });
  expect(agent({ stage_command: sh("kill -15 $$") }).outcome).toEqual({ code: -15 });
});

test("a command that outlives pass_timeout is stopped and reports 124", () => {
  const started = Date.now();
  const { outcome } = agent({ pass_timeout: 1, stage_command: sh("sleep 30") });
  expect(outcome).toEqual({ code: 124 });
  expect(Date.now() - started).toBeLessThan(15_000);
});

test("a pass that is aborted rejects, and its usage row says interrupted straight away", () => {
  const root = makeRoot();
  roots.push(root);
  writeConfig(root, { harness: "claude", stage_command: sh("touch started; sleep 30") });
  const run = inRoot(
    root,
    `import { existsSync } from "node:fs";
     import { runAgent } from ${src("tick/run/agent.ts")};
     import { savedUsage } from ${src("job/usage.ts")};
     const ctl = new AbortController();
     const pass = runAgent("claude", "hi", { source: "stage", job: "acme-1", stage: "build" }, ctl.signal)
       .then(() => "finished", (error) => error.constructor.name);
     while (!existsSync("started")) await Bun.sleep(20);
     ctl.abort();
     console.log(JSON.stringify({ ended: await pass, rows: savedUsage() }));
     process.exit(0);`,
  );
  const { ended, rows } = answer(run);
  expect(ended).toBe("Interrupted");
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ job: "acme-1", outcome: "interrupted", exit: null, cost: null });
});

test("pass_timeout must be a positive whole number of seconds", () => {
  for (const bad of [0, -5, 1.5, "10"]) {
    const { outcome } = agent({ pass_timeout: bad, stage_command: ["true"] });
    expect(outcome).toMatchObject({
      err: expect.stringContaining("`pass_timeout` must be a positive number"),
    });
  }
});

test("a program that is not on PATH is refused by name before anything runs", () => {
  const { root, outcome } = agent({ stage_command: ["no-such-program-xyz"] });
  expect(outcome).toEqual({ err: "no-such-program-xyz is not on PATH" });
  expect(existsSync(join(root, ".planning", "alphonse", "audit.log"))).toBe(false);
});

test("the brief replaces {prompt} as one argument and is never run by a shell", () => {
  const brief = `a $(touch pwned) "quoted" ; echo x`;
  const { root, outcome } = agent(
    { stage_command: sh('printf %s "$0" > brief.txt', "{prompt}") },
    "claude",
    brief,
  );
  expect(outcome).toEqual({ code: 0 });
  expect(readFileSync(join(root, "brief.txt"), "utf8")).toBe(brief);
  expect(existsSync(join(root, "pwned"))).toBe(false);
});

test("the command runs in the project root", () => {
  const { root } = agent({
    stage_command: [
      process.execPath,
      "-e",
      'require("node:fs").writeFileSync("where.txt", process.cwd())',
    ],
  });
  expect(readFileSync(join(root, "where.txt"), "utf8").trim()).toBe(root);
});

test("while the agent runs there is a record of it, and the record is gone afterwards", () => {
  const { root } = agent({
    stage_command: sh(
      // the record is written just after the child starts, so wait for it
      "for i in $(seq 50); do cat .planning/alphonse/run/*.json > seen.json 2>/dev/null && break; sleep 0.1; done",
    ),
  });
  const seen = JSON.parse(readFileSync(join(root, "seen.json"), "utf8"));
  expect(seen.harness).toBe("claude");
  expect(seen.pgid).toBeGreaterThan(0);
  expect(typeof seen.tick).toBe("number");
  expect(readdirSync(join(root, ".planning", "alphonse", "run"))).toEqual(["agent.lock"]);
});

test("the pass is logged: start, the compaction setting, and the exit code", () => {
  const { root } = agent({ stage_command: sh("exit 4") });
  const log = auditText(root);
  expect(log).toContain("claude: start");
  expect(log).toContain("claude: exit 4");
});

const readCompact = sh(
  'printf "%s %s" "${CLAUDE_AUTOCOMPACT_PCT_OVERRIDE-unset}" "${CLAUDE_CODE_AUTO_COMPACT_WINDOW-unset}" > compact.txt',
);
const compactEnv = (root: string) => readFileSync(join(root, "compact.txt"), "utf8");

test("claude is told the percentage to compact at and the window it is a percentage of", () => {
  const { root } = agent({ compact_at: 70, stage_command: readCompact });
  expect(compactEnv(root)).toBe("70 640000");
  expect(auditText(root)).toContain(
    "auto-compact on: CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=70 CLAUDE_CODE_AUTO_COMPACT_WINDOW=640000",
  );
});

test("auto_compact: false sets no compaction variable", () => {
  const { root } = agent({ auto_compact: false, stage_command: readCompact });
  expect(compactEnv(root)).toBe("unset unset");
  expect(auditText(root)).toContain("auto-compact off: no compaction setting applied");
});

test("stage_compact_window replaces the window of a claude pass; compact_window, board chat's, does not", () => {
  const own = { stage_compact_window: 300_000, stage_command: readCompact };
  expect(compactEnv(agent(own).root)).toBe("50 300000");
  const chat = { compact_window: 300_000, stage_command: readCompact };
  expect(compactEnv(agent(chat).root)).toBe("50 640000");
});

test("stage_compact_window must be a whole number claude accepts as a window", () => {
  for (const bad of [0, -1, 99_999, 200_000.5, "200000", "200k", true, { small: 200_000 }]) {
    const { outcome } = agent({ stage_compact_window: bad, stage_command: ["true"] });
    expect(outcome).toMatchObject({
      err: expect.stringContaining("`stage_compact_window` must be a whole number of tokens"),
    });
  }
  expect(agent({ stage_compact_window: 100_000, stage_command: ["true"] }).outcome).toEqual({
    code: 0,
  });
});

test("a tier the caller names does not count under a stage_command, which picks its own model", () => {
  const { root } = agent({ stage_command: readCompact }, "claude", "b", undefined, {
    tier: "small",
  });
  expect(compactEnv(root)).toBe("50 640000");
});

const ON_PATH = { claude: "claude", opencode: "opencode", kiro: "kiro-cli" };

test.each(["claude", "opencode", "kiro"] as const)(
  "the %s process sees which stage it runs, whatever the shell that started tick says",
  (harness) => {
    const root = makeRoot({ harness });
    roots.push(root);
    const bin = join(root, "bin");
    fakeCli(
      bin,
      ON_PATH[harness],
      `printf '%s ' "$ALPHONSE_STAGE" >> ${shquote(join(root, "stages.txt"))}\n`,
    );
    const run = inRoot(
      root,
      `import { runAgent } from ${src("tick/run/agent.ts")};
       await runAgent("${harness}", "hi", { source: "loop", job: "acme-1", stage: "build" });
       await runAgent("${harness}", "hi", { source: "probe" });
       process.exit(0);`,
      { PATH: pathWith(bin), ALPHONSE_STAGE: "from-the-shell" },
    );
    expect(run.code, run.err).toBe(0);
    expect(readFileSync(join(root, "stages.txt"), "utf8")).toBe("build probe ");
  },
);

const realSandbox =
  Boolean(Bun.which("srt")) && (process.platform !== "linux" || Boolean(Bun.which("bwrap")));

test.if(realSandbox)("the stage reaches the agent through the srt sandbox", () => {
  const { root } = agent({
    sandbox: {},
    stage_command: sh('printf %s "$ALPHONSE_STAGE" > .planning/alphonse/stage.txt'),
  });
  expect(readFileSync(join(root, ".planning", "alphonse", "stage.txt"), "utf8")).toBe("test");
});

const readCacheTtl = {
  stage_command: sh('printf %s "${CLAUDE_CODE_PROMPT_CACHE_TTL-unset}" > ttl.txt'),
};
const cacheTtl = (root: string) => readFileSync(join(root, "ttl.txt"), "utf8");

test("a claude pass writes its prompt cache for five minutes; the other CLIs get no such variable", () => {
  expect(cacheTtl(agent(readCacheTtl).root)).toBe("5m");
  expect(cacheTtl(agent(readCacheTtl, "opencode").root)).toBe("unset");
  expect(cacheTtl(agent(readCacheTtl, "kiro").root)).toBe("unset");
});

test("a cache lifetime you set yourself reaches the pass unchanged", () => {
  const { root } = agent(readCacheTtl, "claude", "b", undefined, {
    inherited: { CLAUDE_CODE_PROMPT_CACHE_TTL: "1h" },
  });
  expect(cacheTtl(root)).toBe("1h");
});

test("compaction variables tick inherited from its own shell never reach the pass", () => {
  const inherited = {
    CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "92",
    CLAUDE_CODE_AUTO_COMPACT_WINDOW: "123456",
  };
  const run = (config: object, harness = "claude") =>
    compactEnv(
      agent({ ...config, stage_command: readCompact }, harness, "b", undefined, { inherited }).root,
    );
  expect(run({ auto_compact: false })).toBe("unset unset");
  expect(run({ compact_at: 40 })).toBe("40 640000");
  expect(run({}, "kiro")).toBe("unset unset");
  expect(run({}, "opencode")).toBe("unset unset");
});

test("kiro is told to compact at compact_at percent through the project's cli.json, keeping its other keys", () => {
  const { root } = agent({ compact_at: 65, stage_command: sh("true") }, "kiro", "b", (dir) => {
    mkdirSync(join(dir, ".kiro", "settings"), { recursive: true });
    writeFileSync(join(dir, ".kiro", "settings", "cli.json"), '{"chat.showThinking":"expanded"}');
  });
  expect(JSON.parse(readFileSync(join(root, ".kiro", "settings", "cli.json"), "utf8"))).toEqual({
    "chat.showThinking": "expanded",
    "compaction.autoCompactionThreshold": 65,
  });
  expect(auditText(root)).toContain("kiro: auto-compact on: compaction.autoCompactionThreshold=65");
});

test("opencode is told to keep free what compact_at leaves over, through its config variable", () => {
  const read = 'printf %s "${OPENCODE_CONFIG_CONTENT-unset}" > config.txt';
  const on = agent({ compact_at: 65, stage_command: sh(read) }, "opencode");
  expect(JSON.parse(readFileSync(join(on.root, "config.txt"), "utf8"))).toEqual({
    compaction: { auto: true, buffer: "35%" },
  });
  expect(auditText(on.root)).toContain("opencode: auto-compact on: compaction.buffer=35%");
  const off = agent({ auto_compact: false, stage_command: sh(read) }, "opencode");
  expect(readFileSync(join(off.root, "config.txt"), "utf8")).toBe("unset");
});

test("a broken inherited OpenCode config is refused by name", () => {
  const { outcome } = agent({ stage_command: ["true"] }, "opencode", "b", undefined, {
    inherited: { OPENCODE_CONFIG_CONTENT: "{nope" },
  });
  expect(outcome).toEqual({ err: "OPENCODE_CONFIG_CONTENT does not hold a JSON object" });
});

test("a harness whose login was refused earlier is blocked until the user removes the block file", () => {
  const { outcome } = agent({ stage_command: ["true"] }, "claude", "b", (root) => {
    const dir = join(root, ".planning", "alphonse", "run");
    Bun.spawnSync(["mkdir", "-p", dir]);
    writeFileSync(join(dir, "auth-claude.block"), "");
  });
  expect(outcome).toMatchObject({
    err: expect.stringContaining("claude refused its login earlier"),
  });
  const other = agent({ stage_command: ["true"] }, "kiro", "b", (root) => {
    const dir = join(root, ".planning", "alphonse", "run");
    Bun.spawnSync(["mkdir", "-p", dir]);
    writeFileSync(join(dir, "auth-claude.block"), "");
  });
  expect(other.outcome).toEqual({ code: 0 });
});
