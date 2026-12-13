import { afterEach, expect, test } from "bun:test";
import { answer, inRoot, makeRoot, removeRoot, src } from "../../tick/test/fixture.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    removeRoot(root);
  }
});

const lines = (...events: object[]): string =>
  events.map((event) => JSON.stringify(event)).join("\n");

const CLAUDE = lines(
  { type: "system", subtype: "init", model: "claude-opus-5-5" },
  {
    type: "assistant",
    parent_tool_use_id: null,
    message: {
      id: "m1",
      usage: {
        input_tokens: 2,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 500,
        output_tokens: 1,
      },
      content: [
        { type: "tool_use", id: "tu1", name: "Agent", input: { description: "Check the tests" } },
      ],
    },
  },
  {
    type: "assistant",
    parent_tool_use_id: "tu1",
    message: {
      id: "m2",
      usage: {
        input_tokens: 3,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 300,
        output_tokens: 1,
      },
      content: [{ type: "tool_use", id: "tu2", name: "Bash", input: { command: "bun test" } }],
    },
  },
  {
    type: "assistant",
    parent_tool_use_id: "tu1",
    message: {
      id: "m2",
      usage: {
        input_tokens: 3,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 300,
        output_tokens: 1,
      },
      content: [{ type: "text", text: "all pass" }],
    },
  },
  {
    type: "user",
    parent_tool_use_id: "tu1",
    message: {
      content: [
        { type: "tool_result", is_error: true, content: [{ type: "text", text: "1 fail" }] },
      ],
    },
  },
);

const CLAUDE_RESULT = lines({
  type: "result",
  result: "done",
  modelUsage: {
    "claude-opus-5-5": {
      inputTokens: 10,
      cacheReadInputTokens: 2000,
      cacheCreationInputTokens: 800,
      outputTokens: 90,
    },
    "claude-haiku-5-5": {
      inputTokens: 1,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      outputTokens: 9,
    },
  },
});

const OPENCODE = lines(
  { type: "step_start", sessionID: "ses_a", part: {} },
  {
    type: "tool_use",
    sessionID: "ses_a",
    part: {
      tool: "shell",
      state: { status: "completed", input: { command: "echo hi" }, output: "hi\n" },
    },
  },
  {
    type: "step_finish",
    sessionID: "ses_a",
    part: { tokens: { input: 100, output: 5, reasoning: 2, cache: { read: 40, write: 1 } } },
  },
  { type: "text", sessionID: "ses_child9", part: { text: "from a subagent" } },
  {
    type: "step_finish",
    sessionID: "ses_child9",
    part: { tokens: { input: 10, output: 3, reasoning: 0, cache: { read: 0, write: 0 } } },
  },
);

const KIRO = lines(
  {
    type: "sessionUpdate",
    data: {
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Hel" } },
    },
  },
  {
    type: "sessionUpdate",
    data: {
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "lo" } },
    },
  },
  {
    type: "runError",
    data: { stage: "prompt", message: "You've reached your monthly usage limit." },
  },
);

function read(files: Record<string, string>, body: string): ReturnType<typeof answer> {
  const root = makeRoot();
  roots.push(root);
  return answer(
    inRoot(
      root,
      `import { mkdirSync, writeFileSync } from "node:fs";
       import { join } from "node:path";
       import { RUNS_DIR, closeRun, listRuns, openRun, runDetail, runFinalText } from ${src("job/runs.ts")};
       mkdirSync(RUNS_DIR, { recursive: true });
       for (const [name, text] of Object.entries(${JSON.stringify(files)})) {
         writeFileSync(join(RUNS_DIR, name), text);
       }
       ${body}`,
    ),
  );
}

const head = (harness: string, extra: object = {}) =>
  JSON.stringify({
    alphonse: "run",
    source: "stage",
    harness,
    job: "fx-1",
    stage: "build",
    pid: 999_999_999,
    start: "2026-12-13T10:00:00Z",
    ...extra,
  });
const end = (exit: number) =>
  JSON.stringify({ alphonse: "end", exit, end: "2026-12-13T10:01:00Z" });

test("claude: subagent events are tagged with their Agent call, and the result's modelUsage is the token total", () => {
  const run = read(
    {
      "2026-12-13T10-00-00Z-1.jsonl": `${head("claude")}\n${CLAUDE}\n${CLAUDE_RESULT}\n${end(0)}\n`,
    },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-1")));`,
  );
  expect(run.model).toBe("claude-opus-5-5");
  expect(run.agents).toEqual({
    tu1: {
      label: "Check the tests",
      status: "done",
      tokens: { input: 3, cacheRead: 0, cacheWrite: 300, output: 1 },
    },
  });
  expect(run.tokens).toEqual({ input: 11, cacheRead: 2000, cacheWrite: 800, output: 99 });
  expect(run.events).toEqual([
    {
      agent: "main",
      kind: "tool",
      title: "Agent",
      body: JSON.stringify({ description: "Check the tests" }, null, 2),
    },
    {
      agent: "tu1",
      kind: "tool",
      title: "Bash",
      body: JSON.stringify({ command: "bun test" }, null, 2),
    },
    { agent: "tu1", kind: "text", title: "", body: "all pass" },
    { agent: "tu1", kind: "error", title: "", body: "1 fail" },
  ]);
  expect([run.exit, run.live, run.job, run.stage]).toEqual([0, false, "fx-1", "build"]);
});

test("claude: a run still going counts each API message once, from its stream usage", () => {
  const run = read(
    { "2026-12-13T10-00-00Z-2.jsonl": `${head("claude", { pid: process.pid })}\n${CLAUDE}\n` },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-2")));`,
  );
  expect(run.tokens).toEqual({ input: 5, cacheRead: 0, cacheWrite: 800, output: 2 });
  expect(run.exit).toBeNull();
});

test("opencode: tokens add up per step, reasoning counts as output, another session is a subagent", () => {
  const run = read(
    { "2026-12-13T10-00-00Z-3.jsonl": `${head("opencode")}\n${OPENCODE}\n${end(0)}\n` },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-3")));`,
  );
  expect(run.tokens).toEqual({ input: 110, cacheRead: 40, cacheWrite: 1, output: 10 });
  expect(run.agents).toEqual({
    ses_child9: {
      label: "session child9",
      status: "done",
      tokens: { input: 10, cacheRead: 0, cacheWrite: 0, output: 3 },
    },
  });
  expect(
    run.events.map((event: { kind: string; agent: string }) => `${event.agent}:${event.kind}`),
  ).toEqual(["main:tool", "main:result", "ses_child9:text"]);
});

test("kiro: message chunks join into one text, a run error shows, and tokens are not reported", () => {
  const run = read(
    { "2026-12-13T10-00-00Z-4.jsonl": `${head("kiro")}\n${KIRO}\n${end(1)}\n` },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-4")));`,
  );
  expect(run.tokens).toBeNull();
  expect(run.events).toEqual([
    { agent: "main", kind: "text", title: "", body: "Hello" },
    {
      agent: "main",
      kind: "error",
      title: "prompt",
      body: "You've reached your monthly usage limit.",
    },
  ]);
});

test("plain text output, from a custom stage_command, is kept line by line and is the final text", () => {
  const out = read(
    {},
    `const path = openRun({ source: "stage", harness: "claude", job: "fx-2", stage: "spec" }, 999999999);
     writeFileSync(path, "line one\\nline two", { flag: "a" });
     closeRun(path, 0);
     console.log(JSON.stringify(runFinalText(path)));`,
  );
  expect(out).toBe("line one\nline two");
});

test("the list is newest first without events, a dead pid without an end line is not live, and bad ids are refused", () => {
  const out = read(
    {
      "2026-12-13T09-00-00Z-1.jsonl": `${head("claude")}\n${CLAUDE}\n`,
      "2026-12-13T11-00-00Z-1.jsonl": `${head("claude", { job: "fx-new" })}\n${end(0)}\n`,
    },
    `console.log(JSON.stringify({ list: listRuns(), bad: runDetail("../../job"), missing: runDetail("2026-01-01T00-00-00Z-1") }));`,
  );
  expect(
    out.list.map((run: { job: string; live: boolean; events?: unknown }) => [
      run.job,
      run.live,
      "events" in run,
    ]),
  ).toEqual([
    ["fx-new", false, false],
    ["fx-1", false, false],
  ]);
  expect(out.bad).toBeNull();
  expect(out.missing).toBeNull();
});
