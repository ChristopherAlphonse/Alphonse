import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, inRoot, makeRoot, removeRoot, src } from "../../test/fixture.ts";
import { stageFiles } from "../agents.ts";
import { stamp } from "../stamp.ts";
import { isStamped } from "../stamped.ts";

const MARK = stamp();
let root = "";

beforeAll(() => {
  root = makeRoot();
});
afterAll(() => removeRoot(root));

const put = (name: string, text: string): string => {
  const path = join(root, name);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  return path;
};

test("a JSON agent is ours only when its description carries the stamp", () => {
  expect(isStamped(put("a.json", JSON.stringify({ description: `x ${MARK}` })))).toBe(true);
  expect(isStamped(put("b.json", JSON.stringify({ description: "mine" })))).toBe(false);
  expect(isStamped(put("c.json", JSON.stringify({ prompt: MARK })))).toBe(false);
});

test("a file that is missing, not JSON, or not an object is not ours", () => {
  expect(isStamped(join(root, "missing.json"))).toBe(false);
  expect(isStamped(put("bad.json", "{ nope"))).toBe(false);
  expect(isStamped(put("list.json", "[1]"))).toBe(false);
});

test("every stage file the generator writes counts as ours", () => {
  for (const [rel, text] of Object.entries(stageFiles())) {
    if (rel.includes("-guard-")) {
      continue; // guard rules hold no description
    }
    expect(isStamped(put(`gen/${rel}`, text))).toBe(true);
  }
});

test("a stamped stage agent no stage uses is an orphan; kept, hand-made and unrelated files are not", () => {
  const orphanRoot = makeRoot();
  try {
    const agents = join(orphanRoot, ".kiro", "agents");
    mkdirSync(agents, { recursive: true });
    const stamped = JSON.stringify({ description: `x ${MARK}` });
    writeFileSync(join(agents, "alphonse-gone.json"), stamped);
    writeFileSync(join(agents, "alphonse-kept.json"), stamped);
    writeFileSync(join(agents, "alphonse-mine.json"), JSON.stringify({ description: "by hand" }));
    writeFileSync(join(agents, "other-gone.json"), stamped);
    writeFileSync(join(agents, "alphonse-note.txt"), stamped);
    const run = inRoot(
      orphanRoot,
      `import { stampedOrphans } from ${src("tick/files/stamped.ts")};
       const expected = { ".kiro/agents/alphonse-kept.json": "" };
       console.log(JSON.stringify(stampedOrphans(expected)));`,
    );
    expect(answer(run)).toEqual([".kiro/agents/alphonse-gone.json"]);
  } finally {
    removeRoot(orphanRoot);
  }
});

test("orphans are listed in name order", () => {
  const orphanRoot = makeRoot();
  try {
    const agents = join(orphanRoot, ".kiro", "agents");
    mkdirSync(agents, { recursive: true });
    for (const name of ["alphonse-b", "alphonse-a"]) {
      writeFileSync(join(agents, `${name}.json`), JSON.stringify({ description: MARK }));
    }
    const run = inRoot(
      orphanRoot,
      `import { stampedOrphans } from ${src("tick/files/stamped.ts")};
       console.log(JSON.stringify(stampedOrphans({})));`,
    );
    expect(answer(run)).toEqual([".kiro/agents/alphonse-a.json", ".kiro/agents/alphonse-b.json"]);
  } finally {
    removeRoot(orphanRoot);
  }
});
