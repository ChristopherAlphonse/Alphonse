import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
  { type: "metadata", data: { meteringUsage: [{ value: 0.1, unit: "credit" }] } },
  { type: "metadata", data: { meteringUsage: [{ value: 0.15, unit: "credit" }] } },
  {
    type: "runError",
    data: { stage: "prompt", message: "You've reached your monthly usage limit." },
  },
);

function read(
  files: Record<string, string>,
  body: string,
  subagents: Record<string, string> = {},
): ReturnType<typeof answer> {
  const root = makeRoot();
  roots.push(root);
  const claude = join(root, "claude-home");
  for (const [name, text] of Object.entries(subagents)) {
    const dir = join(claude, "projects", "-w-proj", "sess-1", "subagents");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return answer(
    inRoot(
      root,
      `import { mkdirSync, writeFileSync } from "node:fs";
       import { join } from "node:path";
       import { RUNS_DIR, closeRun, listRuns, openRun, runDetail, runFinalText } from ${src("job/runs.ts")};
       mkdirSync(RUNS_DIR, { recursive: true });
       import { recordRun } from ${src("job/sessions.ts")};
       for (const [name, text] of Object.entries(${JSON.stringify(files)})) {
         writeFileSync(join(RUNS_DIR, name), text);
         recordRun(name.replace(".jsonl", ""), "");
       }
       ${body}`,
      { CLAUDE_CONFIG_DIR: claude },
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
      ref: "tu1",
    },
    {
      agent: "tu1",
      kind: "tool",
      title: "Bash",
      body: JSON.stringify({ command: "bun test" }, null, 2),
      ref: "tu2",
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

test("opencode: subagent text does not become the final answer, and direct tool metadata names the child session", () => {
  const stream = lines(
    { type: "text", sessionID: "ses_main", part: { text: "main answer" } },
    { type: "text", sessionID: "ses_kid", part: { text: "subagent chatter" } },
    {
      type: "tool_use",
      sessionID: "ses_main",
      part: {
        callID: "c1",
        tool: "subagent",
        state: {
          status: "completed",
          input: { description: "Find it" },
          metadata: { sessionID: "ses_child", status: "completed" },
        },
      },
    },
  );
  const out = read(
    { "2026-12-13T10-00-00Z-7.jsonl": `${head("opencode")}\n${stream}\n${end(0)}\n` },
    `const path = join(RUNS_DIR, "2026-12-13T10-00-00Z-7.jsonl");
     const run = runDetail("2026-12-13T10-00-00Z-7");
     console.log(JSON.stringify({
       final: runFinalText(path),
       agents: run.agents,
       text: run.events.filter((event) => event.kind === "text").map((event) => event.body),
     }));`,
  );
  expect(out).toEqual({
    final: "main answer",
    agents: {
      ses_kid: { label: "session es_kid", status: "done", tokens: null },
      ses_child: { label: "Find it", status: "done", tokens: null },
    },
    text: ["main answer", "subagent chatter"],
  });
});

test("kiro: message chunks join into one text, a run error shows, and tokens are not reported", () => {
  const run = read(
    { "2026-12-13T10-00-00Z-4.jsonl": `${head("kiro")}\n${KIRO}\n${end(1)}\n` },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-4")));`,
  );
  expect(run.tokens).toBeNull();
  expect(run.credits).toBeCloseTo(0.25);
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

test("kiro: metadata that only gives the context percentage leaves credits empty", () => {
  const contextOnly = { type: "metadata", data: { contextUsagePercentage: 12.5 } };
  const run = read(
    { "2026-12-13T10-00-00Z-8.jsonl": `${head("kiro")}\n${lines(contextOnly)}\n${end(0)}\n` },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-8")));`,
  );
  expect(run.credits).toBeNull();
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

const TASKS = lines(
  { type: "system", subtype: "init", model: "claude-opus-5-5", session_id: "sess-1" },
  {
    type: "assistant",
    parent_tool_use_id: null,
    message: {
      id: "m1",
      usage: {
        input_tokens: 1,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        output_tokens: 1,
      },
      content: [
        { type: "tool_use", id: "tuA", name: "Agent", input: { description: "Read the spec" } },
      ],
    },
  },
  {
    type: "system",
    subtype: "task_started",
    task_id: "aaa111",
    tool_use_id: "tuA",
    description: "Read the spec",
    task_type: "local_agent",
  },
  {
    type: "system",
    subtype: "task_started",
    task_id: "bbb222",
    tool_use_id: "tuB",
    description: "npm test",
    task_type: "local_bash",
  },
  {
    type: "system",
    subtype: "task_started",
    task_id: "../x",
    tool_use_id: "tuC",
    description: "Bad id",
    task_type: "local_agent",
  },
  {
    type: "system",
    subtype: "task_notification",
    task_id: "aaa111",
    tool_use_id: "tuA",
    status: "completed",
  },
);

const SUBAGENT = lines(
  { type: "user", isSidechain: true, message: { content: "Read the spec" } },
  {
    type: "assistant",
    isSidechain: true,
    message: {
      id: "s1",
      usage: {
        input_tokens: 4,
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: 50,
        output_tokens: 20,
      },
      content: [{ type: "tool_use", id: "r1", name: "Read", input: { file_path: "spec.md" } }],
    },
  },
  {
    type: "user",
    isSidechain: true,
    message: { content: [{ type: "tool_result", tool_use_id: "r1", content: "STATUS: READY" }] },
  },
  {
    type: "assistant",
    isSidechain: true,
    message: {
      id: "s2",
      usage: {
        input_tokens: 1,
        cache_read_input_tokens: 150,
        cache_creation_input_tokens: 0,
        output_tokens: 5,
      },
      content: [{ type: "text", text: "The spec is ready." }],
    },
  },
);

test("claude: a subagent's steps come from its own transcript when the stream left them out", () => {
  const run = read(
    {
      "2026-12-13T10-00-00Z-5.jsonl": `${head("claude", { pid: process.pid, cwd: "/w/proj" })}\n${TASKS}\n`,
    },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-5")));`,
    { "agent-aaa111.jsonl": SUBAGENT, "agent-..%2Fx.jsonl": SUBAGENT },
  );
  expect(run.agents).toEqual({
    tuA: {
      label: "Read the spec",
      status: "done",
      tokens: { input: 5, cacheRead: 250, cacheWrite: 50, output: 25 },
    },
    tuC: { label: "Bad id", status: "live", tokens: null },
  });
  expect(run.events.filter((event: { agent: string }) => event.agent === "tuA")).toEqual([
    {
      agent: "tuA",
      kind: "tool",
      title: "Read",
      body: JSON.stringify({ file_path: "spec.md" }, null, 2),
      ref: "r1",
    },
    { agent: "tuA", kind: "result", title: "", body: "STATUS: READY", ref: "r1" },
    { agent: "tuA", kind: "text", title: "", body: "The spec is ready." },
  ]);
  expect(run.tokens).toEqual({ input: 6, cacheRead: 250, cacheWrite: 50, output: 26 });
});

test("the list filters by job and re-reads a run file only after it changes", () => {
  const out = read(
    {
      "2026-12-13T09-00-00Z-1.jsonl": `${head("claude", { job: "fx-a" })}\n${end(0)}\n`,
      "2026-12-13T10-00-00Z-1.jsonl": `${head("claude", { job: "fx-b" })}\n${end(0)}\n`,
    },
    `const first = listRuns("fx-a");
     const again = listRuns("fx-a");
     const path = join(RUNS_DIR, "2026-12-13T09-00-00Z-1.jsonl");
     writeFileSync(path, ${JSON.stringify(`${head("claude", { job: "fx-a" })}
${CLAUDE_RESULT}
${end(0)}
`)});
     const changed = listRuns("fx-a");
     console.log(JSON.stringify({
       jobs: first.map((run) => run.job),
       same: first[0] === again[0],
       tokens: changed[0].tokens,
       all: listRuns().length,
     }));`,
  );
  expect(out).toEqual({
    jobs: ["fx-a"],
    same: true,
    tokens: { input: 11, cacheRead: 2000, cacheWrite: 800, output: 99 },
    all: 2,
  });
});

test("opencode: a background subagent is listed by its child session id, with its description", () => {
  const run = read(
    {
      "2026-12-13T10-00-00Z-6.jsonl": `${head("opencode")}\n${lines({
        type: "tool_use",
        sessionID: "ses_a",
        part: {
          tool: "subagent",
          state: {
            status: "completed",
            input: { agent: "general", description: "Run echo hi" },
            output: "working in the background",
            metadata: { metadata: { sessionID: "ses_kid", status: "running" } },
          },
        },
      })}\n${end(0)}\n`,
    },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-6").agents));`,
  );
  expect(run).toEqual({ ses_kid: { label: "Run echo hi", status: "done", tokens: null } });
});

test("a new board session hides earlier runs except one still going, and clearing deletes them", () => {
  const out = read(
    {
      "2026-12-13T09-00-00Z-1.jsonl": `${head("claude", { job: "fx-old" })}\n${end(0)}\n`,
      "2026-12-13T11-00-00Z-1.jsonl": `${head("claude", { job: "fx-live", pid: process.pid })}\n${CLAUDE}\n`,
    },
    `import { readdirSync } from "node:fs";
     import { startSession, listSessions } from ${src("job/sessions.ts")};
     import { clearPreviousSessions } from ${src("job/runs.ts")};
     writeFileSync(join(RUNS_DIR, "2026-12-13T08-00-00Z-1.jsonl"), ${JSON.stringify(`${head("claude", { job: "fx-orphan" })}\n${end(0)}\n`)});
     const before = listRuns().map((run) => run.job);
     startSession();
     openRun({ source: "stage", harness: "claude", job: "fx-new" }, 999_999_999);
     const after = listRuns().map((run) => run.job);
     const sessions = listSessions().map((session) => session.runs);
     const removed = clearPreviousSessions();
     console.log(JSON.stringify({ before, after, sessions, removed, files: readdirSync(RUNS_DIR).length, left: listSessions().map((session) => session.runs) }));`,
  );
  expect(out).toEqual({
    before: ["fx-live", "fx-old"],
    after: ["fx-new", "fx-live"],
    sessions: [1, 2],
    removed: 2,
    files: 2,
    left: [1, 1],
  });
});

const claudeTool = (id: string, name: string) => ({
  type: "assistant",
  parent_tool_use_id: null,
  message: { id, content: [{ type: "tool_use", id: `tu-${id}`, name, input: {} }] },
});

test("claude: a compaction is an event in the transcript, and the tool mix splits at it", () => {
  const stream = lines(
    { type: "system", subtype: "init", model: "claude-sonnet-5-5", session_id: "s1" },
    claudeTool("a1", "Read"),
    claudeTool("a2", "Read"),
    claudeTool("a3", "Grep"),
    { type: "system", subtype: "status", status: "compacting", compact_output_chars: 0 },
    { type: "system", subtype: "status", status: null, compact_result: "success" },
    {
      type: "system",
      subtype: "compact_boundary",
      compact_metadata: { trigger: "auto", pre_tokens: 29_141, post_tokens: 3843 },
    },
    claudeTool("a4", "Edit"),
    {
      type: "system",
      subtype: "status",
      status: null,
      compact_result: "failed",
      compact_error: "too_few_groups",
    },
  );
  const run = read(
    { "2026-12-13T10-00-00Z-20.jsonl": `${head("claude")}\n${stream}\n${end(0)}\n` },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-20")));`,
  );
  expect(run.compactions).toBe(1);
  expect(run.toolMix).toEqual([{ Read: 2, Grep: 1 }, { Edit: 1 }]);
  expect(run.events.filter((event: { kind: string }) => event.kind !== "tool")).toEqual([
    { agent: "main", kind: "compact", title: "auto", body: "29141 → 3843 tokens" },
    { agent: "main", kind: "error", title: "compaction failed", body: "too_few_groups" },
  ]);
});

test("kiro: an ACP compaction_update that completes is a compaction, one that fails is an error", () => {
  const update = (body: object) => ({ type: "sessionUpdate", data: { update: body } });
  const stream = lines(
    update({ sessionUpdate: "tool_call", toolCallId: "t1", title: "read", rawInput: {} }),
    update({ sessionUpdate: "compaction_update", compactionId: "c1", status: "in_progress" }),
    update({ sessionUpdate: "compaction_update", compactionId: "c1", status: "completed" }),
    update({ sessionUpdate: "tool_call", toolCallId: "t2", title: "shell", rawInput: {} }),
    update({
      sessionUpdate: "compaction_update",
      compactionId: "c2",
      status: "failed",
      error: "summary too long",
    }),
  );
  const run = read(
    { "2026-12-13T10-00-00Z-21.jsonl": `${head("kiro")}\n${stream}\n${end(0)}\n` },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-21")));`,
  );
  expect(run.compactions).toBe(1);
  expect(run.toolMix).toEqual([{ read: 1 }, { shell: 1 }]);
  expect(run.events.filter((event: { kind: string }) => event.kind !== "tool")).toEqual([
    { agent: "main", kind: "compact", title: "", body: "c1" },
    { agent: "main", kind: "error", title: "compaction failed", body: "summary too long" },
  ]);
});

test("a run with no compaction has one tool mix segment, and a subagent's tools stay out of it", () => {
  const run = read(
    { "2026-12-13T10-00-00Z-22.jsonl": `${head("claude")}\n${CLAUDE}\n${end(0)}\n` },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-22")));`,
  );
  expect(run.compactions).toBe(0);
  expect(run.toolMix).toEqual([{ Agent: 1 }]);
});
