import { expect, test } from "bun:test";
import { stageArgv } from ".././run/argv.ts";
import { stagePrompt } from ".././run/prompt.ts";

test("the built-in harness command gets the brief as its last argument", () => {
  expect(stageArgv(undefined, "claude", "brief")).toEqual([
    "claude",
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "brief",
  ]);
  expect(stageArgv(undefined, "opencode", "brief")).toEqual([
    "opencode",
    "run",
    "--format",
    "json",
    "brief",
  ]);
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
  expect(brief).toContain("Stage build: swe, write build.md.");
  expect(brief).toContain("job fx-1");
  expect(brief).toContain("Do not move the job");
});

test("stage briefs share their fixed start and end with the job id, so a prompt cache can reuse them", () => {
  const a = stagePrompt("aa-1", "build", "x");
  const b = stagePrompt("bb-2", "spec", "y");
  const fixed = a.slice(0, a.indexOf("Stage "));
  expect(fixed.length).toBeGreaterThan(50);
  expect(b.startsWith(fixed)).toBe(true);
  expect(a.endsWith("Alphonse job aa-1.")).toBe(true);
});
