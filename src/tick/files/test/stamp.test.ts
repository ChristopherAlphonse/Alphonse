import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, inRoot, makeRoot, removeRoot, src } from "../../test/fixture.ts";
import { STAMP, stamp } from "../stamp.ts";

test("STAMP matches a generation mark inside a description and nothing shorter", () => {
  const mark = `alphonse-gen v1 sha256:${"a".repeat(64)}`;
  expect(STAMP.test(`Alphonse build stage agent. ${mark}`)).toBe(true);
  expect(STAMP.test(`alphonse-gen v12 sha256:${"0".repeat(64)}`)).toBe(true);
  expect(STAMP.test(`alphonse-gen v1 sha256:${"a".repeat(63)}`)).toBe(false);
  expect(STAMP.test(`alphonse-gen v1 sha256:${"A".repeat(64)}`)).toBe(false);
  expect(STAMP.test(`alphonse-gen sha256:${"a".repeat(64)}`)).toBe(false);
});

test("stamp returns a mark that STAMP accepts, and the same mark each time", () => {
  expect(stamp()).toMatch(STAMP);
  expect(stamp()).toBe(stamp());
});

let root = "";
beforeAll(() => {
  root = makeRoot();
  mkdirSync(join(root, ".planning", "alphonse"), { recursive: true });
});
afterAll(() => removeRoot(root));

const stampIn = (): string =>
  answer(
    inRoot(
      root,
      `import { stamp } from ${src("tick/files/stamp.ts")}; console.log(JSON.stringify(stamp()));`,
    ),
  );

test("the mark changes when the project's pipeline.json changes, so stale agents show up", () => {
  const plain = stampIn();
  writeFileSync(
    join(root, ".planning", "alphonse", "pipeline.json"),
    JSON.stringify({
      stages: [{ id: "docs-check", workflow: "build", label: "Docs", brief: "check docs" }],
      order: { build: ["spec", "build", "docs-check", "ship"] },
    }),
  );
  const custom = stampIn();
  expect(custom).toMatch(STAMP);
  expect(custom).not.toBe(plain);
});
