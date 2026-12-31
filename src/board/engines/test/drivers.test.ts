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
const state = { session: "", seed: "" };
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

test("claude parse reads the answer, session, reported tokens and the model that answered", () => {
  const out = JSON.stringify({
    result: "done",
    session_id: "s9",
    usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 1, other: 100 },
    modelUsage: { "claude-opus": {} },
  });
  expect(claude.parse(done(out), state)).toEqual({
    answer: "done",
    session: "s9",
    reported: 16,
    model: "claude-opus",
  });
});

test("claude parse leaves the model out when none is reported", () => {
  const parsed = claude.parse(done(JSON.stringify({ result: "x", session_id: "s" })), state);
  expect(parsed).toEqual({ answer: "x", session: "s", reported: 0 });
});

test("claude parse turns an is_error reply into an error", () => {
  const out = JSON.stringify({ is_error: true, result: "boom" });
  expect(claude.parse(done(out), state)).toEqual({ error: "boom" });
  expect(claude.parse(done(JSON.stringify({ is_error: true })), state)).toEqual({
    error: "claude reported an error",
  });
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
  expect(opencode.parse(done("\x1b[32mhello\x1b[0m\n"), { session: "s", seed: "" })).toEqual({
    answer: "hello",
    session: "s",
  });
});

test("opencode parse reads its JSON events: main text, session and step tokens", () => {
  const out = [
    JSON.stringify({ type: "text", sessionID: "ses_main", part: { text: "working" } }),
    JSON.stringify({ type: "text", sessionID: "ses_child", part: { text: "child text" } }),
    JSON.stringify({
      type: "step_finish",
      sessionID: "ses_child",
      part: { tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 2, write: 3 } } },
    }),
    JSON.stringify({
      type: "step_finish",
      sessionID: "ses_main",
      part: { tokens: { input: 10, output: 4, reasoning: 1, cache: { read: 5, write: 2 } } },
    }),
    JSON.stringify({ type: "text", sessionID: "ses_main", part: { text: "the answer" } }),
  ].join("\n");
  expect(opencode.parse(done(`${out}\n`), state)).toEqual({
    answer: "the answer",
    session: "ses_main",
    reported: 22,
  });
});

test("opencode parse reports an error event and keeps plain text as a fallback", () => {
  const error = JSON.stringify({ type: "error", sessionID: "ses_main", error: "rate limited" });
  expect(opencode.parse(done(`${error}\n`), state)).toEqual({ error: "rate limited" });
  expect(opencode.parse(done("\x1b[32mhello\x1b[0m\n"), state)).toEqual({
    answer: "hello",
    session: "",
  });
  expect(opencode.parse(done('{"hello":"world"}\n'), state)).toEqual({
    answer: '{"hello":"world"}',
    session: "",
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
