import { expect, test } from "bun:test";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HARNESSES } from "./env.ts";
import { TOKEN_PARSERS, auditSize, refusalsSince, tokensFrom } from "./runusage.ts";

test("claude's json result gives its token usage", () => {
  const text = JSON.stringify({
    type: "result",
    usage: {
      input_tokens: 10,
      output_tokens: 20,
      cache_read_input_tokens: 30,
      cache_creation_input_tokens: 40,
    },
  });
  expect(tokensFrom("claude", text)).toEqual({
    input: 10,
    output: 20,
    cache_read: 30,
    cache_write: 40,
  });
});

test("plain text, or a result without usage, gives no tokens instead of zeros", () => {
  expect(tokensFrom("claude", "just some text")).toBeNull();
  expect(tokensFrom("claude", "{}")).toEqual({
    input: 0,
    output: 0,
    cache_read: 0,
    cache_write: 0,
  });
});

test("every CLI has a token entry and the unwired ones report none", () => {
  expect(Object.keys(TOKEN_PARSERS).sort()).toEqual([...HARNESSES].sort());
  expect(tokensFrom("opencode", '{"usage":{"input_tokens":1}}')).toBeNull();
  expect(tokensFrom("kiro", "anything")).toBeNull();
});

test("only guard blocks logged after the run started are counted", () => {
  const file = join(mkdtempSync(join(tmpdir(), "audit-")), "audit.log");
  const line = (actor: string, action: string) => `${JSON.stringify({ actor, action })}\n`;
  writeFileSync(file, line("guard", "blocked"));
  const start = auditSize(file);
  const added = [
    line("guard", "blocked"),
    line("tick", "tick"),
    "not json\n",
    line("guard", "blocked"),
  ];
  appendFileSync(file, added.join(""));
  expect(refusalsSince(start, file)).toBe(2);
  expect(refusalsSince(0, file)).toBe(3);
});
