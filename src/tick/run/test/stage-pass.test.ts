import { afterEach, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STAGE_RULES } from "../../../job/pipeline/pipeline.ts";
import { answer, inRoot, makeRoot, removeRoot, src, writeConfig } from "../../test/fixture.ts";
import { modelOverride } from "../stage-pass.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

const PROGRAMS = { claude: "claude", opencode: "opencode", kiro: "kiro-cli" } as const;
type Cli = keyof typeof PROGRAMS;

type Seen = {
  args: string[];
  config: string;
  compact: { pct?: string; window?: string };
  kiro: unknown;
};

/** Runs one pass with a fake CLI on PATH and returns the arguments and settings it was given. */
function pass(
  harness: Cli,
  stage: string,
  config: object = {},
  offered: string[] = [],
  tier?: string,
): Seen {
  const root = makeRoot();
  roots.push(root);
  writeConfig(root, { harness, auto_compact: false, ...config });
  const bin = join(root, "fake-bin");
  mkdirSync(bin);
  const seen = join(root, "seen.json");
  const models = JSON.stringify({ models: offered.map((id) => ({ model_id: id })) });
  const kiroSettings = JSON.stringify(join(root, ".kiro", "settings", "cli.json"));
  const program = join(bin, PROGRAMS[harness]);
  writeFileSync(
    program,
    `#!${process.execPath}
const args = process.argv.slice(2);
if (args.includes("--list-models")) { console.log(${JSON.stringify(models)}); process.exit(0); }
const env = process.env;
const kiro = Bun.file(${kiroSettings});
await Bun.write(${JSON.stringify(seen)}, JSON.stringify({
  args,
  config: env.OPENCODE_CONFIG_CONTENT ?? "",
  compact: { pct: env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE, window: env.CLAUDE_CODE_AUTO_COMPACT_WINDOW },
  kiro: (await kiro.exists()) ? await kiro.json() : null,
}));
`,
  );
  chmodSync(program, 0o755);
  answer(
    inRoot(
      root,
      `import { runStagePass } from ${src("tick/run/stage-pass.ts")};
       const code = await runStagePass(${JSON.stringify(harness)}, { source: "stage", id: "fx-1", stage: ${JSON.stringify(stage)}, hint: "do it", jobHint: "", tier: ${JSON.stringify(tier)} });
       console.log(JSON.stringify(code));
       process.exit(0);`,
      { PATH: `${bin}:${process.env["PATH"] ?? ""}` },
    ),
  );
  return JSON.parse(readFileSync(seen, "utf8"));
}

const valueOf = (args: string[], name: string): string | undefined =>
  args.includes(name) ? args[args.indexOf(name) + 1] : undefined;

test("a stage pass runs as its own agent on every CLI, without repeating that agent's rules", () => {
  for (const harness of ["claude", "opencode", "kiro"] as const) {
    const { args } = pass(harness, "build");
    expect(`${harness} ${valueOf(args, "--agent")}`).toBe(`${harness} alphonse-build`);
    expect(args.at(-1)).toContain("Alphonse job fx-1.");
    expect(args.at(-1)).not.toContain(STAGE_RULES);
  }
});

test("opencode makes the stage agent a primary one for its pass only", () => {
  expect(JSON.parse(pass("opencode", "ship").config)).toEqual({
    agents: { "alphonse-ship": { mode: "primary" } },
  });
});

test("a stage with no generated agent runs as before, with the rules in its prompt", () => {
  const { args } = pass("claude", "no-such-stage");
  expect(args).not.toContain("--agent");
  expect(args.at(-1)).toContain(STAGE_RULES);
});

test("a stage_command keeps the rules in its prompt, because it names no agent", () => {
  const { args } = pass("claude", "build", { stage_command: ["claude", "{prompt}"] });
  expect(args).toHaveLength(1);
  expect(args[0]).toContain(STAGE_RULES);
});

test("kiro runs a stage on its default model when the account lacks the stage's own", () => {
  expect(valueOf(pass("kiro", "spec", {}, ["auto", "claude-haiku-4.5"]).args, "--model")).toBe(
    "auto",
  );
  expect(pass("kiro", "build", {}, ["auto", "claude-haiku-4.5"]).args).not.toContain("--model");
});

test("no model is named when kiro lists none, or on another CLI", () => {
  expect(modelOverride("kiro", "spec", [])).toBeNull();
  expect(modelOverride("claude", "spec", ["auto"])).toBeNull();
  expect(modelOverride("opencode", "spec", ["auto"])).toBeNull();
});

test("a pass moved to another tier names that tier's model, except on opencode, which has none", () => {
  expect(modelOverride("claude", "repair", [], "mid")).toBe("sonnet");
  expect(modelOverride("opencode", "repair", [], "mid")).toBeNull();
  const raised = modelOverride("kiro", "repair", [], "mid") ?? "";
  expect(raised).toContain("sonnet");
  expect(modelOverride("kiro", "repair", ["auto", raised], "mid")).toBe(raised);
  expect(modelOverride("kiro", "repair", ["auto"], "mid")).toBe("auto");
});

const compactingAt = (pct: number) => ({ auto_compact: true, compact_at: pct });

test.each([
  ["small", "build", "200000"],
  ["mid", "remediate", "640000"],
  ["large", "spec", "640000"],
] as const)(
  "a %s tier stage compacts at a share of that tier's window on claude, and of the model's own window elsewhere",
  (_tier, stage, window) => {
    expect(pass("claude", stage, compactingAt(65)).compact).toEqual({ pct: "65", window });

    const kiro = pass("kiro", stage, compactingAt(65));
    expect(kiro.compact).toEqual({});
    expect(kiro.kiro).toEqual({ "compaction.autoCompactionThreshold": 65 });

    const opencode = pass("opencode", stage, compactingAt(65));
    expect(opencode.compact).toEqual({});
    expect(JSON.parse(opencode.config).compaction).toEqual({ auto: true, buffer: "35%" });
  },
);

test("a repair pass raised to another tier gets that tier's window", () => {
  const own = pass("claude", "repair", compactingAt(50));
  expect(own.compact.window).toBe("200000");
  const raised = pass("claude", "repair", compactingAt(50), [], "mid");
  expect(valueOf(raised.args, "--model")).toBe("sonnet");
  expect(raised.compact.window).toBe("640000");
});

test("a pass whose model is unknown gets the large window, so it never compacts early", () => {
  expect(pass("claude", "no-such-stage", compactingAt(50)).compact.window).toBe("640000");
  const custom = { ...compactingAt(50), stage_command: ["claude", "{prompt}"] };
  expect(pass("claude", "build", custom).compact.window).toBe("640000");
});
