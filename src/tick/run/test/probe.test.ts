import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

function probe(script: string): { root: string; outcome: { ok: true } | { err: string } } {
  const root = makeRoot();
  roots.push(root);
  writeConfig(root, { harness: "claude", stage_command: ["sh", "-c", script, "sh", "{prompt}"] });
  const skill = join(root, "home", ".claude", "skills", "alphonse");
  mkdirSync(skill, { recursive: true });
  writeFileSync(join(skill, "SKILL.md"), `---\nname: alphonse\n${DESCRIPTION}\n---\n`);
  const run = inRoot(
    root,
    `import { probeCli } from ${src("tick/run/probe.ts")};
     try { await probeCli("claude"); console.log(JSON.stringify({ ok: true })); }
     catch (error) { console.log(JSON.stringify({ err: error.message })); }
     process.exit(0);`,
    { HOME: join(root, "home") },
  );
  return { root, outcome: answer(run) };
}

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
