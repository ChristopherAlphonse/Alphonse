import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { locked } from "../lock.ts";
import { appendToFile, replaceFile } from "../plain-file.ts";
import { audit } from "../time.ts";

const VICTIM_TEXT = "export PATH\n";

function stateWithLink(name: string): { state: string; victim: string } {
  const folder = mkdtempSync(join(tmpdir(), "alphonse-plain-"));
  const victim = join(folder, "zshrc");
  const state = mkdtempSync(join(folder, "state-"));
  writeFileSync(victim, VICTIM_TEXT);
  symlinkSync(victim, join(state, name));
  return { state, victim };
}

test("a plain file is replaced and appended to", () => {
  const path = join(mkdtempSync(join(tmpdir(), "alphonse-plain-")), "log");
  replaceFile(path, "one\n");
  appendToFile(path, "two\n");
  expect(readFileSync(path, "utf8")).toBe("one\ntwo\n");
  replaceFile(path, "three\n");
  expect(readFileSync(path, "utf8")).toBe("three\n");
});

test("a link an agent left in the state folder does not redirect a write", () => {
  const writes: [string, (state: string) => void][] = [
    ["run.log", (state) => appendToFile(join(state, "run.log"), "evil\n")],
    ["note.md", (state) => replaceFile(join(state, "note.md"), "evil\n")],
    ["audit.log", (state) => audit(state, "tick", "status", "j1", "evil")],
    ["job.lock", (state) => locked(state, () => null)],
  ];
  for (const [name, write] of writes) {
    const { state, victim } = stateWithLink(name);
    expect(() => write(state)).toThrow();
    expect(readFileSync(victim, "utf8")).toBe(VICTIM_TEXT);
  }
});

test("a link to a file that does not exist yet does not create it", () => {
  const state = mkdtempSync(join(tmpdir(), "alphonse-plain-"));
  const target = join(state, "created");
  symlinkSync(target, join(state, "audit.log"));
  expect(() => audit(state, "tick", "status")).toThrow();
  expect(existsSync(target)).toBe(false);
});
