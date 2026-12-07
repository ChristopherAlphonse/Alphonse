import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Refused } from "../lib/errors.ts";
import { EVALS } from "./paths.ts";
import { parseModelId, readModels, readTask, taskNames } from "./task.ts";

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function scratch(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "eval-task-"));
  made.push(dir);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(dir, rel, ".."), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  return dir;
}

const refusal = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    if (e instanceof Refused) {
      expect(e.code).toBe(2);
      return e.message;
    }
    throw e;
  }
  throw new Error("expected a refusal");
};

test("the three shipped tasks and models.json read cleanly", () => {
  expect(taskNames(EVALS)).toEqual(["careful-refactor", "fix-function", "two-file-feature"]);
  for (const name of taskNames(EVALS)) {
    const task = readTask(EVALS, name);
    expect(task.timeLimitSeconds).toBe(600);
    expect(task.prompt).toContain("bun test");
  }
  const models = readModels(join(EVALS, "models.json"));
  expect(models.find((m) => m.reference)?.id).toBe("claude:sonnet");
});

test("a missing task or a bad eval.json refuses with exit 2", () => {
  const good = { "t/repo/TASK.md": "do it", "t/hidden/x": "" };
  expect(refusal(() => readTask(scratch(good), "nope"))).toContain("nope/eval.json is missing");
  const bad = (spec: string) => readTask(scratch({ ...good, "t/eval.json": spec }), "t");
  expect(refusal(() => bad("{"))).toContain("not valid JSON");
  expect(refusal(() => bad('{"allowed":[],"timeLimitSeconds":5}'))).toContain('"allowed"');
  expect(refusal(() => bad('{"allowed":["a",1],"timeLimitSeconds":5}'))).toContain('"allowed"');
  expect(refusal(() => bad('{"allowed":["a"],"timeLimitSeconds":0}'))).toContain(
    "timeLimitSeconds",
  );
  const noHidden = scratch({
    "t/repo/TASK.md": "x",
    "t/eval.json": '{"allowed":["a"],"timeLimitSeconds":5}',
  });
  expect(refusal(() => readTask(noHidden, "t"))).toContain("t/hidden/ is missing");
});

test("model ids split at the first colon and name a known CLI", () => {
  expect(parseModelId("opencode:provider/free:latest")).toEqual({
    cli: "opencode",
    model: "provider/free:latest",
  });
  expect(parseModelId("kiro-cli:claude-haiku-4.5").cli).toBe("kiro-cli");
  expect(refusal(() => parseModelId("haiku"))).toContain("cli:model");
  expect(refusal(() => parseModelId("gemini:x"))).toContain("cli:model");
  expect(refusal(() => parseModelId("claude:"))).toContain("cli:model");
});

test("a bad models.json entry refuses with exit 2", () => {
  const models = (body: unknown) => {
    const dir = scratch({ "models.json": JSON.stringify(body) });
    return readModels(join(dir, "models.json"));
  };
  expect(refusal(() => models({ models: [] }))).toContain("non-empty");
  expect(refusal(() => models({ models: [{ id: "claude:haiku", reps: 0 }] }))).toContain("reps");
  expect(refusal(() => models({ models: [{ reps: 1 }] }))).toContain('"id"');
  expect(
    refusal(() => models({ models: [{ id: "claude:haiku", reps: 1, reference: "yes" }] })),
  ).toContain('"reference"');
  expect(refusal(() => models({ models: [{ id: "claude:haiku", reps: 1 }] }))).toContain(
    "exactly one",
  );
  expect(models({ models: [{ id: "claude:sonnet", reps: 1, reference: true }] })[0]).toEqual({
    id: "claude:sonnet",
    cli: "claude",
    model: "sonnet",
    reps: 1,
    reference: true,
  });
});
