import { afterEach, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, inRoot, makeRoot, removeRoot, src, writeConfig } from "../../test/fixture.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

const DESCRIPTION = "description: the skill under test";
const COPY_LINE = `src=$(printf %s "$1" | sed -n 's/^Read the file \\([^ ]*\\) .*/\\1/p'); dst=$(printf %s "$1" | sed -n 's/.* to \\([^ ]*\\), exactly.*/\\1/p'); grep '^description:' "$src" > "$dst"`;

const PROGRAMS = { claude: "claude", opencode: "opencode", kiro: "kiro-cli" } as const;
const SKILL_HOMES = {
  claude: ".claude/skills",
  opencode: ".config/opencode/skills",
  kiro: ".kiro/skills",
} as const;
type Cli = keyof typeof PROGRAMS;
type Probed = { root: string; outcome: { ok: true } | { err: string } };

function runProbe(
  root: string,
  harness: Cli,
  config: object,
  env: Record<string, string> = {},
): Probed {
  writeConfig(root, { harness, ...config });
  const skill = join(root, "home", SKILL_HOMES[harness], "alphonse");
  mkdirSync(skill, { recursive: true });
  writeFileSync(join(skill, "SKILL.md"), `---\nname: alphonse\n${DESCRIPTION}\n---\n`);
  const run = inRoot(
    root,
    `import { probeCli } from ${src("tick/run/probe.ts")};
     try { await probeCli(${JSON.stringify(harness)}); console.log(JSON.stringify({ ok: true })); }
     catch (error) { console.log(JSON.stringify({ err: error.message })); }
     process.exit(0);`,
    { HOME: join(root, "home"), ...env },
  );
  return { root, outcome: answer(run) };
}

function newRoot(): string {
  const root = makeRoot();
  roots.push(root);
  return root;
}

const probe = (script: string): Probed =>
  runProbe(newRoot(), "claude", { stage_command: ["sh", "-c", script, "sh", "{prompt}"] });

/** Probes with a fake CLI on PATH that copies the line, and returns every call it was given. */
function probeBuiltIn(
  harness: Cli,
  offered: string[] = [],
  config: object = {},
): { calls: string[][]; windowOf: string; outcome: Probed["outcome"] } {
  const root = newRoot();
  const bin = join(root, "fake-bin");
  mkdirSync(bin);
  const seen = join(root, "calls.jsonl");
  const window = join(root, "window.txt");
  const models = JSON.stringify({ models: offered.map((id) => ({ model_id: id })) });
  const program = join(bin, PROGRAMS[harness]);
  writeFileSync(
    program,
    `#!${process.execPath}
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args[0] === "--version") { console.log("9.9.9"); process.exit(0); }
appendFileSync(${JSON.stringify(seen)}, JSON.stringify(args) + "\\n");
if (args.includes("--list-models")) { console.log(${JSON.stringify(models)}); process.exit(0); }
writeFileSync(${JSON.stringify(window)}, process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW ?? "");
const [, source, target] = /^Read the file (\\S+) .* to (\\S+), exactly/.exec(args.at(-1));
writeFileSync(target, readFileSync(source, "utf8").split("\\n").find((line) => line.startsWith("description:")));
`,
  );
  chmodSync(program, 0o755);
  const { outcome } = runProbe(root, harness, config, {
    PATH: `${bin}:${process.env["PATH"] ?? ""}`,
  });
  const calls = readFileSync(seen, "utf8")
    .trim()
    .split("\n")
    .map((line): string[] => JSON.parse(line));
  return { calls, windowOf: readFileSync(window, "utf8"), outcome };
}

const modelOf = (args: string[] = []): string | undefined =>
  args.includes("--model") ? args[args.indexOf("--model") + 1] : undefined;

const record = (root: string) => join(root, ".planning", "alphonse", "probe.json");

test("a CLI that reads the skill and writes the file passes, and its version is recorded", () => {
  const { root, outcome } = probe(COPY_LINE);
  expect(outcome).toEqual({ ok: true });
  expect(Object.keys(JSON.parse(readFileSync(record(root), "utf8")))).toEqual(["claude"]);
});

test("a CLI that cannot write fails loudly and records nothing", () => {
  const { root, outcome } = probe("exit 0");
  expect(outcome).toMatchObject({ err: expect.stringContaining("could not write a file") });
  expect(existsSync(record(root))).toBe(false);
});

test("a CLI that writes but cannot read the skill fails loudly", () => {
  const { root, outcome } = probe(
    `dst=$(printf %s "$1" | sed -n 's/.* to \\([^ ]*\\), exactly.*/\\1/p'); echo denied > "$dst"`,
  );
  expect(outcome).toMatchObject({ err: expect.stringContaining("could not read") });
  expect(existsSync(record(root))).toBe(false);
});

test("a CLI that exits with an error is reported as that, not as a permission change", () => {
  const { root, outcome } = probe("echo quota reached >&2; exit 1");
  expect(outcome).toMatchObject({ err: expect.stringContaining("exited with code 1") });
  expect(existsSync(record(root))).toBe(false);
});

const writing = (text: string) =>
  probe(
    `dst=$(printf %s "$1" | sed -n 's/.* to \\([^ ]*\\), exactly.*/\\1/p'); printf '${text}' > "$dst"`,
  );

test.each([
  ["a line break inside it", "description: the skill\\n  under test\\n"],
  ["quotes around it", '"description: the skill under test"'],
  ["a code block around it", "```\\ndescription: the skill under test\\n```\\n"],
])("a copy of the line with %s still proves the skill was read", (_name, text) => {
  expect(writing(text).outcome).toEqual({ ok: true });
});

test.each([
  ["part of the line", "description: the skill"],
  ["the description without its key", "the skill under test"],
  ["a reworded line", "description: a skill being tested"],
])("%s does not prove it, and the error shows what was written", (_name, text) => {
  const { root, outcome } = writing(text);
  expect(outcome).toMatchObject({ err: expect.stringContaining("could not read") });
  expect(outcome).toMatchObject({ err: expect.stringContaining(JSON.stringify(text)) });
  expect(existsSync(record(root))).toBe(false);
});

test.each([
  ["claude", [], "haiku"],
  ["kiro", ["auto", "claude-haiku-4.5"], "claude-haiku-4.5"],
  ["kiro", [], "claude-haiku-4.5"],
  ["kiro", ["auto", "claude-sonnet-4.5"], "auto"],
  ["opencode", [], undefined],
] as const)("%s, offered %j, is probed on model %s", (harness, offered, model) => {
  const { calls, outcome } = probeBuiltIn(harness, [...offered]);
  expect(outcome).toEqual({ ok: true });
  expect(modelOf(calls.at(-1))).toBe(model);
});

test("the claude probe compacts at the small tier's window", () => {
  const { windowOf } = probeBuiltIn("claude", [], { auto_compact: true });
  expect(windowOf).toBe("200000");
});

test("a stage_command is probed exactly as written, and kiro is not asked for its models", () => {
  const { calls } = probeBuiltIn("kiro", ["auto"], { stage_command: ["kiro-cli", "{prompt}"] });
  expect(calls).toEqual([[expect.stringMatching(/^Read the file /)]]);
});
