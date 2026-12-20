import { afterEach, expect, test } from "bun:test";
import { answer, inRoot, makeRoot, removeRoot, src, writeConfig } from "../../test/fixture.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

type Outcome = { ok: string } | { err: string };

function harnessFor(config: Record<string, unknown> | null, given?: string): Outcome {
  const root = makeRoot();
  roots.push(root);
  if (config) {
    writeConfig(root, config);
  }
  return answer(
    inRoot(
      root,
      `import { harnessFor } from ${src("tick/install/harness.ts")};
       try { console.log(JSON.stringify({ ok: harnessFor(${JSON.stringify(given)}) })); }
       catch (error) { console.log(JSON.stringify({ err: error.message })); }`,
    ),
  );
}

test("the harness comes from config.json when none is given", () => {
  expect(harnessFor({ harness: "kiro" })).toEqual({ ok: "kiro" });
});

test("a given harness that matches config.json is accepted", () => {
  expect(harnessFor({ harness: "kiro" }, "kiro")).toEqual({ ok: "kiro" });
});

test("a harness that is no longer supported is refused, given or in config.json", () => {
  for (const removed of ["claude", "opencode"]) {
    expect(harnessFor({ harness: "kiro" }, removed)).toEqual({
      err: `unknown harness '${removed}', expected one of kiro`,
    });
    expect(harnessFor({ harness: removed })).toEqual({
      err: `harness in config.json is '${removed}', expected one of kiro`,
    });
  }
});

test("an unknown given harness is refused before config.json is read", () => {
  const result = harnessFor(null, "emacs");
  expect(result).toEqual({
    err: "unknown harness 'emacs', expected one of kiro",
  });
});

test("a missing config.json, or one with no harness, asks for one", () => {
  for (const config of [null, {}, { harness: null }]) {
    const result = harnessFor(config);
    expect("err" in result && result.err).toContain("set harness in config.json");
  }
});

test("a harness in config.json that is not kiro is refused with its value", () => {
  expect(harnessFor({ harness: "vim" })).toEqual({
    err: "harness in config.json is 'vim', expected one of kiro",
  });
});
