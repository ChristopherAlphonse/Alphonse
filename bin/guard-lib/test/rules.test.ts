import { expect, test } from "bun:test";
import { isRecord, isStrings, parseRules, rulesFor } from "../rules.ts";

const valid = { deny: ["a"], ask: [], allow: ["b*"], no_write: ["c"], write_only: [] };

test("isRecord accepts plain objects only", () => {
  expect(isRecord({})).toBe(true);
  expect(isRecord({ a: 1 })).toBe(true);
  expect(isRecord(null)).toBe(false);
  expect(isRecord([])).toBe(false);
  expect(isRecord("x")).toBe(false);
  expect(isRecord(5)).toBe(false);
});

test("isStrings accepts an array of strings, empty included", () => {
  expect(isStrings([])).toBe(true);
  expect(isStrings(["a", "b"])).toBe(true);
  expect(isStrings(["a", 1])).toBe(false);
  expect(isStrings("a")).toBe(false);
  expect(isStrings({})).toBe(false);
});

test("parseRules returns the five lists", () => {
  expect(parseRules(valid)).toEqual(valid);
});

test("parseRules drops keys it does not know", () => {
  expect(parseRules({ ...valid, extra: 1 })).toEqual(valid);
});

test("parseRules throws when a list is missing, not a list, or holds a non-string", () => {
  for (const key of Object.keys(valid)) {
    const { [key]: _gone, ...without } = valid as Record<string, unknown>;
    expect(() => parseRules(without)).toThrow("bad rules");
    expect(() => parseRules({ ...valid, [key]: "x" })).toThrow("bad rules");
    expect(() => parseRules({ ...valid, [key]: [1] })).toThrow("bad rules");
  }
});

test("parseRules throws on a value that is not an object", () => {
  for (const raw of [null, [], "rules", 3, undefined]) {
    expect(() => parseRules(raw)).toThrow("bad rules");
  }
});

test("an agent named in agent_writes gets its own write areas, any other keeps the shared ones", () => {
  const rules = parseRules({ ...valid, agent_writes: { "alphonse-build": ["**/.worktrees/**"] } });
  expect(rulesFor(rules, "alphonse-build").write_only).toEqual(["**/.worktrees/**"]);
  for (const other of [undefined, "Explore", "toString", 7]) {
    expect(rulesFor(rules, other)).toEqual(rules);
  }
  expect(() => parseRules({ ...valid, agent_writes: { a: "x" } })).toThrow("bad rules");
});

test("approves_folder_reads is off unless the rules file turns it on", () => {
  expect(parseRules({ ...valid, approves_folder_reads: true }).approves_folder_reads).toBe(true);
  expect(parseRules({ ...valid, approves_folder_reads: false })).toEqual(valid);
  expect(() => parseRules({ ...valid, approves_folder_reads: "yes" })).toThrow("bad rules");
});
