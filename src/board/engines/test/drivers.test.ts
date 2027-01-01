import { expect, test } from "bun:test";
import { claude } from "../claude.ts";
import { kiro } from "../kiro.ts";
import { opencode } from "../opencode.ts";
import { MAX_QUESTION_CHARS, tail, type Turn } from "../types.ts";

const turn: Turn = {
  exe: "/bin/agent",
  me: "/skill/bin/job",
  system: "SYS",
  question: "what next?",
  session: "",
  model: "",
  effort: "",
  review: false,
};
const done = (out: string, err = "", code = 0) => ({ code, out, err });
const state = { session: "" };
const after = (list: string[], flag: string): string | undefined =>
  list.includes(flag) ? list[list.indexOf(flag) + 1] : undefined;

test("claude passes the question as stdin, cut to the limit", () => {
  const [, stdin] = claude.args({ ...turn, question: "q".repeat(MAX_QUESTION_CHARS + 50) });
  expect(stdin?.length).toBe(MAX_QUESTION_CHARS);
});

test("claude allows git commands outside review mode and withholds them in review mode", () => {
  const [normal] = claude.args(turn);
  const [review] = claude.args({ ...turn, review: true });
  expect(normal).toContain("Bash(git commit*)");
  expect(normal).toContain("Bash(git push*)");
  expect(review.some((arg) => arg.startsWith("Bash(git"))).toBe(false);
});

test("claude limits the shell to the job CLI and turns MCP off", () => {
  const [args] = claude.args(turn);
  expect(args[0]).toBe("/bin/agent");
  expect(args).toContain("Bash(/skill/bin/job times)");
  expect(after(args, "--mcp-config")).toBe('{"mcpServers":{}}');
  expect(args).toContain("--strict-mcp-config");
  expect(after(args, "--append-system-prompt")).toBe("SYS");
});

test("kiro runs non-interactive so its trust list applies", () => {
  const [args] = kiro.args(turn);
  expect(args).toContain("--no-interactive");
  expect(args).toContain("--trust-tools=execute_bash,fs_read");
});

test("claude adds model, effort and resume only when given", () => {
  const [bare] = claude.args(turn);
  for (const flag of ["--model", "--effort", "--resume"]) {
    expect(bare).not.toContain(flag);
  }
  const [full] = claude.args({ ...turn, model: "opus", effort: "high", session: "s1" });
  expect(after(full, "--model")).toBe("opus");
  expect(after(full, "--effort")).toBe("high");
  expect(after(full, "--resume")).toBe("s1");
});

const jsonl = (events: object[]): string => `${events.map((e) => JSON.stringify(e)).join("\n")}\n`;
const claudeUsage = (input: number, cacheRead: number, cacheWrite: number, output: number) => ({
  input_tokens: input,
  cache_read_input_tokens: cacheRead,
  cache_creation_input_tokens: cacheWrite,
  output_tokens: output,
});
const request = (id: string, usage: object, parent: string | null = null) => ({
  type: "assistant",
  parent_tool_use_id: parent,
  message: { id, usage },
});
const claudeResult = {
  type: "result",
  result: "done",
  session_id: "s9",
  usage: claudeUsage(9000, 90_000, 9000, 900),
  modelUsage: { "claude-opus": {} },
};
const claudeAnswer = { answer: "done", session: "s9", model: "claude-opus" };

test("claude parse reports the size of the last main request, not the turn's total", () => {
  const out = jsonl([
    request("m1", claudeUsage(10, 0, 1000, 5)),
    request("m1", claudeUsage(10, 0, 1000, 5)),
    request("sub1", claudeUsage(7, 7000, 700, 70), "tu1"),
    request("m2", claudeUsage(3, 1000, 200, 40)),
    request("m2", claudeUsage(3, 1000, 200, 40)),
    request("sub2", claudeUsage(8, 8000, 800, 80), "tu1"),
    claudeResult,
  ]);
  expect(claude.parse(done(out), state)).toEqual({ ...claudeAnswer, reported: 1243 });
});

test("claude parse reports the smaller request that follows a compaction inside the turn", () => {
  const out = jsonl([
    request("m1", claudeUsage(10, 99_000, 1000, 5)),
    { type: "system", subtype: "compact_boundary" },
    request("m2", claudeUsage(2, 0, 5000, 30)),
    claudeResult,
  ]);
  expect(claude.parse(done(out), state)).toEqual({ ...claudeAnswer, reported: 5032 });
});

test("claude parse skips a message with no usage, such as a synthetic one", () => {
  const out = jsonl([
    request("m1", claudeUsage(3, 1000, 200, 40)),
    request("synthetic", claudeUsage(0, 0, 0, 0)),
    { type: "assistant", message: { id: "bare" } },
    claudeResult,
  ]);
  expect(claude.parse(done(out), state)).toEqual({ ...claudeAnswer, reported: 1243 });
});

test("claude parse leaves the size out when only the turn's total is known", () => {
  expect(claude.parse(done(JSON.stringify(claudeResult)), state)).toEqual(claudeAnswer);
  const onlySubagent = jsonl([request("sub1", claudeUsage(7, 7000, 700, 70), "tu1"), claudeResult]);
  expect(claude.parse(done(onlySubagent), state)).toEqual(claudeAnswer);
});

test("claude parse leaves the model out when none is reported", () => {
  const parsed = claude.parse(done(JSON.stringify({ result: "x", session_id: "s" })), state);
  expect(parsed).toEqual({ answer: "x", session: "s" });
});

test("claude parse turns an is_error reply into an error", () => {
  const out = JSON.stringify({ is_error: true, result: "boom" });
  expect(claude.parse(done(out), state)).toEqual({ error: "boom" });
  expect(claude.parse(done(JSON.stringify({ is_error: true })), state)).toEqual({
    error: "claude reported an error",
  });
});

test("claude parse drops the session only when claude cannot find it", () => {
  const failed = (errors: string[]) =>
    claude.parse(done(JSON.stringify({ type: "result", is_error: true, errors }), "", 1), state);
  const unknownId = "No conversation found with session ID: 1111";
  const badId = 'Error: --resume requires a valid session ID. Provided value "k1" is not a UUID';
  expect(failed([unknownId])).toEqual({ error: unknownId, dropSession: true });
  expect(failed([badId])).toEqual({ error: badId, dropSession: true });
  expect(failed(["overloaded"])).toEqual({ error: "overloaded" });
});

test("claude parse reports stderr, then stdout, when the output is not JSON", () => {
  expect(claude.parse(done("junk", " bad flag \n", 2), state)).toEqual({ error: "bad flag" });
  expect(claude.parse(done(" plain text "), state)).toEqual({ error: "plain text" });
  expect(claude.parse(done(""), state)).toEqual({ error: "claude returned nothing" });
});

test("an error message keeps only the last 500 characters", () => {
  expect(tail(`${"a".repeat(600)}END`)).toHaveLength(500);
  expect(tail(`${"a".repeat(600)}END`).endsWith("END")).toBe(true);
  const parsed = claude.parse(done(`${"x".repeat(900)}END`), state);
  expect("error" in parsed && parsed.error.length).toBe(500);
});

test("opencode joins model and effort unless the model already names a variant", () => {
  const model = (args: Partial<Turn>) => after(opencode.args({ ...turn, ...args })[0], "--model");
  expect(model({ model: "p/m", effort: "high" })).toBe("p/m#high");
  expect(model({ model: "p/m#max", effort: "high" })).toBe("p/m#max");
  expect(model({ model: "p/m" })).toBe("p/m");
  expect(model({ effort: "high" })).toBeUndefined();
});

test("opencode sends the prompt as the last argument, not on stdin, and resumes by session", () => {
  const [args, stdin] = opencode.args({ ...turn, session: "alphonse-1" });
  expect(stdin).toBeNull();
  expect(args.at(-1)).toBe("SYS\n\nUser: what next?");
  expect(after(args, "--format")).toBe("json");
  expect(after(args, "--session")).toBe("alphonse-1");
  expect(opencode.args(turn)[0]).not.toContain("--session");
});

test("opencode mints its own session ids", () => {
  expect(opencode.freshSession?.()).toMatch(/^alphonse-[0-9a-f-]{36}$/);
});

test("opencode parse strips colour codes and keeps the session it was given", () => {
  expect(opencode.parse(done("\x1b[32mhello\x1b[0m\n"), { session: "s" })).toEqual({
    answer: "hello",
    session: "s",
    compacted: true,
  });
});

const text = (session: string, body: string) => ({
  type: "text",
  sessionID: session,
  part: { text: body },
});
const step = (session: string, input: number, read: number, write: number, output: number) => ({
  type: "step_finish",
  sessionID: session,
  part: { tokens: { input, output, reasoning: 1, cache: { read, write } } },
});

test("opencode parse reports the size of the last main step, not the turn's total", () => {
  const out = jsonl([
    text("ses_main", "working"),
    step("ses_main", 10, 0, 1000, 4),
    text("ses_child", "child text"),
    step("ses_child", 100, 2000, 300, 20),
    step("ses_main", 10, 1000, 200, 4),
    text("ses_main", "the answer"),
    step("ses_child", 100, 4000, 300, 20),
  ]);
  expect(opencode.parse(done(out), state)).toEqual({
    answer: "the answer",
    session: "ses_main",
    reported: 1215,
    request: 1210,
  });
});

test("opencode parse reports the smaller step that follows a compaction inside the turn", () => {
  const out = jsonl([
    step("ses_main", 10, 99_000, 1000, 4),
    step("ses_main", 5000, 0, 0, 30),
    text("ses_main", "the answer"),
  ]);
  expect(opencode.parse(done(out), state)).toMatchObject({ reported: 5031 });
});

const compactedIn = (sizes: number[], lastRequest?: number) => {
  const steps = sizes.map((size) => step("ses_main", size, 0, 0, 900));
  const out = jsonl([...steps, text("ses_main", "the answer")]);
  const parsed = opencode.parse(done(out), { session: "", lastRequest });
  return "compacted" in parsed;
};

test("opencode parse takes a request smaller than the one before it for a compaction", () => {
  expect(compactedIn([1000, 1200])).toBe(false);
  expect(compactedIn([1000, 400])).toBe(true);
  expect(compactedIn([1000, 400, 1200])).toBe(true);
});

test("opencode parse compares the first request with the previous turn's last one", () => {
  expect(compactedIn([1000, 1200], 900)).toBe(false);
  expect(compactedIn([1000, 1200], 1100)).toBe(true);
});

test("opencode parse keeps the last known size when a later step carries no tokens", () => {
  const out = jsonl([
    step("ses_main", 10, 1000, 200, 4),
    text("ses_main", "the answer"),
    { type: "step_finish", sessionID: "ses_main", part: {} },
  ]);
  expect(opencode.parse(done(out), state)).toMatchObject({ reported: 1215 });
});

test("opencode parse reports an error event and keeps plain text as a fallback", () => {
  const error = JSON.stringify({ type: "error", sessionID: "ses_main", error: "rate limited" });
  expect(opencode.parse(done(`${error}\n`), state)).toEqual({ error: "rate limited" });
  expect(opencode.parse(done("\x1b[32mhello\x1b[0m\n"), state)).toEqual({
    answer: "hello",
    session: "",
    compacted: true,
  });
  expect(opencode.parse(done('{"hello":"world"}\n'), state)).toEqual({
    answer: '{"hello":"world"}',
    session: "",
    compacted: true,
  });
});

test("opencode parse errors on a non-zero exit or empty output", () => {
  expect(opencode.parse(done("", "\x1b[31mbad\x1b[0m", 1), state)).toEqual({ error: "bad" });
  expect(opencode.parse(done("partial", "", 1), state)).toEqual({ error: "partial" });
  expect(opencode.parse(done("  ", "", 0), state)).toEqual({ error: "opencode exited 0" });
});

test("kiro puts system and question in one prompt argument and trusts only two tools", () => {
  const [args, stdin] = kiro.args({ ...turn, session: "k1", model: "m", effort: "low" });
  expect(stdin).toBeNull();
  expect(args.at(-1)).toBe("SYS\n\nUser: what next?");
  expect(args).toContain("--trust-tools=execute_bash,fs_read");
  expect(after(args, "--resume-id")).toBe("k1");
  expect(after(args, "--model")).toBe("m");
  expect(after(args, "--effort")).toBe("low");
  expect(kiro.args(turn)[0]).not.toContain("--resume-id");
});

test("kiro cuts the question to the limit", () => {
  const [args] = kiro.args({ ...turn, question: "q".repeat(MAX_QUESTION_CHARS + 50) });
  expect(args.at(-1)).toBe(`SYS\n\nUser: ${"q".repeat(MAX_QUESTION_CHARS)}`);
});

const kiroEnd = {
  type: "runFinished",
  data: { status: "success", finalText: "ok", sessionId: "k1" },
};
const kiroUpdate = (sessionUpdate: string) => ({
  type: "sessionUpdate",
  data: { update: { sessionUpdate } },
});

test("kiro parse reports the message of a run that ended with runError", () => {
  const failed = (data: object) =>
    kiro.parse(done(jsonl([{ type: "runError", data }]), "", 1), state);
  expect(failed({ sessionId: null, stage: "prompt", message: "limit reached" })).toEqual({
    error: "limit reached",
    dropSession: true,
  });
  expect(failed({ stage: "prompt" })).toEqual({ error: "kiro failed", dropSession: true });
});

test("kiro parse says when the session was compacted during the turn", () => {
  const plain = kiro.parse(done(jsonl([kiroUpdate("tool_call"), kiroEnd])), state);
  expect(plain).not.toHaveProperty("compacted");
  const compacted = kiro.parse(done(jsonl([kiroUpdate("compaction_update"), kiroEnd])), state);
  expect(compacted).toMatchObject({ answer: "ok", compacted: true });
});
