import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, inRoot, makeRoot, removeRoot, src } from "../../test/fixture.ts";
import { opencodePolicies, opencodeRules } from "../../core/policy.ts";
import { stageFiles } from "../agents.ts";
import { GENERATED_NOTICE, noticeBlock } from "../shared.ts";
import { stamp } from "../stamp.ts";
import { isGeneratedAgent, isStamped } from "../stamped.ts";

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

test("isGeneratedAgent needs the alphonse- name prefix and a stamped description", () => {
  const agent = { description: `Alphonse build stage agent. ${MARK}` };
  expect(isGeneratedAgent("alphonse-build", agent)).toBe(true);
  expect(isGeneratedAgent("other-build", agent)).toBe(false);
  expect(isGeneratedAgent("alphonse-build", { description: "hand written" })).toBe(false);
  expect(isGeneratedAgent("alphonse-build", { description: 3 })).toBe(false);
  expect(isGeneratedAgent("alphonse-build", null)).toBe(false);
  expect(isGeneratedAgent("alphonse-build", "text")).toBe(false);
});

test("a markdown agent is ours only when its front matter description carries the stamp", () => {
  const ours = put(
    "a.md",
    `---\nname: alphonse-x\ndescription: Alphonse x. ${MARK}\n---\n\nbody\n`,
  );
  const stampInBody = put("b.md", `---\nname: alphonse-x\ndescription: mine\n---\n\n${MARK}\n`);
  const noFront = put("c.md", `description: Alphonse x. ${MARK}\n`);
  expect(isStamped(ours)).toBe(true);
  expect(isStamped(stampInBody)).toBe(false);
  expect(isStamped(noFront)).toBe(false);
});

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

const opencodeCfg = (extra: object = {}, agents: object = {}) =>
  JSON.stringify({ permissions: opencodeRules(), agents, policies: opencodePolicies(), ...extra });
const goodAgent = { "alphonse-build": { description: `x ${MARK}` } };

test("opencode.jsonc is ours when it holds only our permissions, policies and stamped agents", () => {
  expect(isStamped(put("one/opencode.jsonc", opencodeCfg({}, goodAgent)))).toBe(true);
  expect(isStamped(put("two/opencode.jsonc", opencodeCfg()))).toBe(true);
  const older = JSON.stringify({ permissions: opencodeRules(), agents: {} });
  expect(isStamped(put("old/opencode.jsonc", older))).toBe(true);
});

test("opencode.jsonc is ours under today's notice block and under the older `//` line", () => {
  const old = `// ${GENERATED_NOTICE}\n`;
  expect(isStamped(put("block/opencode.jsonc", noticeBlock() + opencodeCfg()))).toBe(true);
  expect(isStamped(put("line/opencode.jsonc", old + opencodeCfg()))).toBe(true);
  expect(isStamped(put("mine/opencode.jsonc", `/* mine */\n${opencodeCfg()}`))).toBe(false);
});

test("an opencode.jsonc from before the v2 config, with its agents under `agent`, is still ours", () => {
  const v1 = (agent: object) => JSON.stringify({ permissions: opencodeRules(), agent });
  expect(isStamped(put("v1/opencode.jsonc", v1(goodAgent)))).toBe(true);
  expect(isStamped(put("v1-mine/opencode.jsonc", v1({ mine: { description: "mine" } })))).toBe(
    false,
  );
});

test("opencode.jsonc with a foreign key, permissions, policies, hand-made agent or comments is not ours", () => {
  expect(isStamped(put("a/opencode.jsonc", opencodeCfg({ model: "x" })))).toBe(false);
  expect(isStamped(put("b/opencode.jsonc", JSON.stringify({ permissions: [] })))).toBe(false);
  expect(isStamped(put("f/opencode.jsonc", opencodeCfg({ policies: [] })))).toBe(false);
  expect(
    isStamped(
      put("c/opencode.jsonc", opencodeCfg({}, { "alphonse-build": { description: "mine" } })),
    ),
  ).toBe(false);
  expect(isStamped(put("d/opencode.jsonc", opencodeCfg({}, { mine: { description: MARK } })))).toBe(
    false,
  );
  expect(isStamped(put("e/opencode.jsonc", `// edited\n${opencodeCfg()}`))).toBe(false);
});

test("every stage file the generator writes counts as ours", () => {
  for (const harness of ["claude", "kiro"] as const) {
    for (const [rel, text] of Object.entries(stageFiles(harness))) {
      if (rel.includes("-guard-")) {
        continue; // guard rules hold no description
      }
      expect(isStamped(put(`gen/${rel}`, text))).toBe(true);
    }
  }
});

test("a stamped stage agent no stage uses is an orphan; kept, hand-made and unrelated files are not", () => {
  const orphanRoot = makeRoot();
  try {
    const agents = join(orphanRoot, ".claude", "agents");
    mkdirSync(agents, { recursive: true });
    writeFileSync(join(agents, "alphonse-gone.md"), `---\ndescription: x ${MARK}\n---\n\nold\n`);
    writeFileSync(join(agents, "alphonse-kept.md"), `---\ndescription: x ${MARK}\n---\n\nnew\n`);
    writeFileSync(join(agents, "alphonse-mine.md"), "---\ndescription: written by hand\n---\n");
    writeFileSync(join(agents, "other-gone.md"), `---\ndescription: x ${MARK}\n---\n`);
    writeFileSync(join(agents, "alphonse-note.txt"), MARK);
    const run = inRoot(
      orphanRoot,
      `import { stampedOrphans } from ${src("tick/files/stamped.ts")};
       const expected = { ".claude/agents/alphonse-kept.md": "" };
       console.log(JSON.stringify(stampedOrphans("claude", expected)));`,
    );
    expect(answer(run)).toEqual([".claude/agents/alphonse-gone.md"]);
  } finally {
    removeRoot(orphanRoot);
  }
});

test("orphans are listed in name order and a harness without a stage-agent folder has none", () => {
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
       console.log(JSON.stringify([stampedOrphans("kiro", {}), stampedOrphans("opencode", {}), stampedOrphans("claude", {})]));`,
    );
    expect(answer(run)).toEqual([
      [".kiro/agents/alphonse-a.json", ".kiro/agents/alphonse-b.json"],
      [],
      [],
    ]);
  } finally {
    removeRoot(orphanRoot);
  }
});
