import { expect, test } from "bun:test";
import { stageArgv, stagePrompt } from "./run.ts";

test("the built-in harness command gets the brief as its last argument", () => {
  expect(stageArgv(undefined, "claude", "brief")).toEqual(["claude", "-p", "brief"]);
  expect(stageArgv(undefined, "opencode", "brief")).toEqual(["opencode", "run", "brief"]);
});

test("stage_command runs any CLI, with {prompt} replaced by the brief", () => {
  expect(stageArgv(["mycli", "--in", "{prompt}", "--json"], "claude", "x y")).toEqual([
    "mycli",
    "--in",
    "x y",
    "--json",
  ]);
});

test("a malformed stage_command falls back to the harness command", () => {
  expect(stageArgv([], "kiro", "b")[0]).toBe("kiro-cli");
  expect(stageArgv(["ok", 3], "kiro", "b")[0]).toBe("kiro-cli");
  expect(stageArgv("claude -p", "claude", "b")[0]).toBe("claude");
});

test("the stage brief names the job and stage and keeps the agent off the job's state", () => {
  const brief = stagePrompt("fx-1", "build", "swe, write build.md.");
  expect(brief).toContain("job fx-1, stage build");
  expect(brief).toContain("swe, write build.md.");
  expect(brief).toContain("Do not move the job");
});
