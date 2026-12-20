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

const METERED = lines({
  type: "metadata",
  data: { meteringUsage: [{ value: 0.5, unit: "credit" }] },
});

const kiroUpdate = (body: object) => ({ type: "sessionUpdate", data: { update: body } });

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
       import { recordRun } from ${src("job/sessions.ts")};
       for (const [name, text] of Object.entries(${JSON.stringify(files)})) {
         writeFileSync(join(RUNS_DIR, name), text);
         recordRun(name.replace(".jsonl", ""), "");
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

test("kiro: a run still going has no exit and is live", () => {
  const run = read(
    { "2026-12-13T10-00-00Z-2.jsonl": `${head("kiro", { pid: process.pid })}\n${KIRO}\n` },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-2")));`,
  );
  expect([run.exit, run.live, run.job, run.stage]).toEqual([null, true, "fx-1", "build"]);
});

test("kiro: message chunks join into one text, a run error shows, and credits add up", () => {
  const run = read(
    { "2026-12-13T10-00-00Z-4.jsonl": `${head("kiro")}\n${KIRO}\n${end(1)}\n` },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-4")));`,
  );
  expect(run.credits).toBeCloseTo(0.25);
  expect([run.exit, run.live]).toEqual([1, false]);
  expect(run.events).toEqual([
    { kind: "text", title: "", body: "Hello" },
    {
      kind: "error",
      title: "prompt",
      body: "You've reached your monthly usage limit.",
    },
  ]);
});

test("plain text output, from a custom stage_command, is kept line by line and is the final text", () => {
  const out = read(
    {},
    `const path = openRun({ source: "stage", harness: "kiro", job: "fx-2", stage: "spec" }, 999999999);
     writeFileSync(path, "line one\\nline two", { flag: "a" });
     closeRun(path, 0);
     console.log(JSON.stringify(runFinalText(path)));`,
  );
  expect(out).toBe("line one\nline two");
});

test("the list is newest first without events, a dead pid without an end line is not live, and bad ids are refused", () => {
  const out = read(
    {
      "2026-12-13T09-00-00Z-1.jsonl": `${head("kiro")}\n${KIRO}\n`,
      "2026-12-13T11-00-00Z-1.jsonl": `${head("kiro", { job: "fx-new" })}\n${end(0)}\n`,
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

test("the list filters by job and re-reads a run file only after it changes", () => {
  const out = read(
    {
      "2026-12-13T09-00-00Z-1.jsonl": `${head("kiro", { job: "fx-a" })}\n${end(0)}\n`,
      "2026-12-13T10-00-00Z-1.jsonl": `${head("kiro", { job: "fx-b" })}\n${end(0)}\n`,
    },
    `const first = listRuns("fx-a");
     const again = listRuns("fx-a");
     const path = join(RUNS_DIR, "2026-12-13T09-00-00Z-1.jsonl");
     writeFileSync(path, ${JSON.stringify(`${head("kiro", { job: "fx-a" })}
${METERED}
${end(0)}
`)});
     const changed = listRuns("fx-a");
     console.log(JSON.stringify({
       jobs: first.map((run) => run.job),
       same: first[0] === again[0],
       credits: [first[0].credits, changed[0].credits],
       all: listRuns().length,
     }));`,
  );
  expect(out).toEqual({
    jobs: ["fx-a"],
    same: true,
    credits: [null, 0.5],
    all: 2,
  });
});

test("a new board session hides earlier runs except one still going, and clearing deletes them", () => {
  const out = read(
    {
      "2026-12-13T09-00-00Z-1.jsonl": `${head("kiro", { job: "fx-old" })}\n${end(0)}\n`,
      "2026-12-13T11-00-00Z-1.jsonl": `${head("kiro", { job: "fx-live", pid: process.pid })}\n${KIRO}\n`,
    },
    `import { readdirSync } from "node:fs";
     import { startSession, listSessions } from ${src("job/sessions.ts")};
     import { clearPreviousSessions } from ${src("job/runs.ts")};
     writeFileSync(join(RUNS_DIR, "2026-12-13T08-00-00Z-1.jsonl"), ${JSON.stringify(`${head("kiro", { job: "fx-orphan" })}\n${end(0)}\n`)});
     const before = listRuns().map((run) => run.job);
     startSession();
     openRun({ source: "stage", harness: "kiro", job: "fx-new" }, 999_999_999);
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

test("kiro: an ACP compaction_update that completes is a compaction, one that fails is an error", () => {
  const stream = lines(
    kiroUpdate({ sessionUpdate: "tool_call", toolCallId: "t1", title: "read", rawInput: {} }),
    kiroUpdate({ sessionUpdate: "compaction_update", compactionId: "c1", status: "in_progress" }),
    kiroUpdate({ sessionUpdate: "compaction_update", compactionId: "c1", status: "completed" }),
    kiroUpdate({ sessionUpdate: "tool_call", toolCallId: "t2", title: "shell", rawInput: {} }),
    kiroUpdate({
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
    { kind: "compact", title: "", body: "c1" },
    { kind: "error", title: "compaction failed", body: "summary too long" },
  ]);
});

test("a run with no compaction has one tool mix segment, and a tool call pairs with its result", () => {
  const stream = lines(
    kiroUpdate({ sessionUpdate: "tool_call", toolCallId: "t1", title: "read", rawInput: {} }),
    kiroUpdate({
      sessionUpdate: "tool_call_update",
      toolCallId: "t1",
      status: "completed",
      content: [{ type: "content", content: { type: "text", text: "file body" } }],
    }),
    kiroUpdate({ sessionUpdate: "tool_call", toolCallId: "t2", title: "read", rawInput: {} }),
    kiroUpdate({
      sessionUpdate: "tool_call_update",
      toolCallId: "t2",
      status: "failed",
      rawOutput: "no such file",
    }),
  );
  const run = read(
    { "2026-12-13T10-00-00Z-22.jsonl": `${head("kiro")}\n${stream}\n${end(0)}\n` },
    `console.log(JSON.stringify(runDetail("2026-12-13T10-00-00Z-22")));`,
  );
  expect(run.compactions).toBe(0);
  expect(run.toolMix).toEqual([{ read: 2 }]);
  expect(run.events.filter((event: { kind: string }) => event.kind !== "tool")).toEqual([
    { kind: "result", title: "", body: "file body", ref: "t1" },
    { kind: "error", title: "", body: "no such file", ref: "t2" },
  ]);
});
