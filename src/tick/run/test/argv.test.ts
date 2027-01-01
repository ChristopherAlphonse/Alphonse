import { afterEach, expect, test } from "bun:test";
import { answer, inRoot, makeRoot, removeRoot, src, writeConfig } from "../../test/fixture.ts";
import { stageArgv } from "../argv.ts";

test("each harness has its own command with the brief as the last argument", () => {
  expect(stageArgv(undefined, "claude", "B")).toEqual([
    "claude",
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "B",
  ]);
  expect(stageArgv(undefined, "opencode", "B")).toEqual([
    "opencode",
    "run",
    "--standalone",
    "--format",
    "json",
    "B",
  ]);
  expect(stageArgv(undefined, "kiro", "B")).toEqual([
    "kiro-cli",
    "chat",
    "--v3",
    "--output-format",
    "stream-json",
    "--trust-tools=read_file",
    "--agent",
    "alphonse",
    "B",
  ]);
});

test("a stage pass names its agent on every CLI, and a model only when one is given", () => {
  for (const harness of ["claude", "opencode", "kiro"] as const) {
    const named = stageArgv(undefined, harness, "B", { agent: "alphonse-spec" });
    expect(named.slice(-3)).toEqual(["--agent", "alphonse-spec", "B"]);
    expect(named.filter((arg) => arg === "--agent")).toHaveLength(1);
    const pinned = stageArgv(undefined, harness, "B", { agent: "alphonse-spec", model: "m" });
    expect(pinned.slice(-3)).toEqual(["--model", "m", "B"]);
  }
});

test("a custom command gets no agent or model added", () => {
  expect(stageArgv(["mycli", "{prompt}"], "claude", "x", { agent: "a", model: "m" })).toEqual([
    "mycli",
    "x",
  ]);
});

test("the brief is passed as it is, with spaces, quotes and newlines intact", () => {
  const brief = `line one\nline "two" $HOME 'three'`;
  expect(stageArgv(undefined, "claude", brief).at(-1)).toBe(brief);
});

test("{prompt} is replaced everywhere it appears, in every argument", () => {
  expect(
    stageArgv(["run", "--in={prompt}", "{prompt}", "{prompt}{prompt}"], "claude", "x"),
  ).toEqual(["run", "--in=x", "x", "xx"]);
});

test("a custom command without {prompt} gets no brief appended", () => {
  expect(stageArgv(["mycli", "--go"], "kiro", "x")).toEqual(["mycli", "--go"]);
});

test("a brief that contains {prompt} is not expanded a second time", () => {
  expect(stageArgv(["c", "{prompt}"], "claude", "{prompt}")).toEqual(["c", "{prompt}"]);
});

test("the custom command given in config is not changed", () => {
  const custom = ["mycli", "{prompt}"];
  stageArgv(custom, "claude", "x");
  expect(custom).toEqual(["mycli", "{prompt}"]);
});

test("anything but a non-empty list of strings falls back to the harness command", () => {
  for (const bad of [undefined, null, "claude -p", 3, {}, [], ["ok", 3], [null]]) {
    expect(stageArgv(bad, "claude", "b")).toEqual([
      "claude",
      "-p",
      "--output-format",
      "stream-json",
      "--verbose",
      "b",
    ]);
  }
});

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

function configured(config: Record<string, unknown> | null): unknown {
  const root = makeRoot();
  roots.push(root);
  if (config) {
    writeConfig(root, config);
  }
  return answer(
    inRoot(
      root,
      `import { customStageCommand } from ${src("tick/run/argv.ts")};
       console.log(JSON.stringify(customStageCommand() ?? null));`,
    ),
  );
}

test("customStageCommand reads stage_command from config.json", () => {
  expect(configured({ harness: "claude", stage_command: ["mycli", "{prompt}"] })).toEqual([
    "mycli",
    "{prompt}",
  ]);
});

test("customStageCommand is empty when there is no config.json or no stage_command", () => {
  expect(configured(null)).toBeNull();
  expect(configured({ harness: "claude" })).toBeNull();
});
