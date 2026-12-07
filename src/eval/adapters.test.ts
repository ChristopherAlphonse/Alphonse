// claude-haiku.stdout and kiro-haiku.stdout are real CLI output saved by the spike.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ADAPTERS } from "./adapters.ts";

const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8");

test("each adapter pins the model and passes the task text as the last word", () => {
  expect(ADAPTERS.claude.command("haiku", "do it")).toEqual([
    "claude",
    "-p",
    "--output-format",
    "json",
    "--model",
    "haiku",
    "do it",
  ]);
  expect(ADAPTERS.opencode.command("p/free", "do it")).toEqual([
    "opencode",
    "run",
    "--auto",
    "--model",
    "p/free",
    "do it",
  ]);
  const kiro = ADAPTERS["kiro-cli"].command("claude-haiku-4.5", "do it");
  expect(kiro.slice(0, 2)).toEqual(["kiro-cli", "chat"]);
  expect(kiro).toContain("--no-interactive");
  expect(kiro.slice(-3)).toEqual(["--model", "claude-haiku-4.5", "do it"]);
});

test("real claude output gives the model id, tokens with cache, and cost", () => {
  // input = 18 fresh + 273315 cache reads + 29604 cache writes
  expect(ADAPTERS.claude.parse(fixture("claude-haiku.stdout"), "", 0)).toEqual({
    reportedModel: "claude-haiku-5-5",
    inputTokens: 302937,
    outputTokens: 7580,
    costUsd: 0.012445750000000004,
    providerError: null,
  });
});

test("real kiro output ends in a successful runFinished and reports no tokens", () => {
  expect(ADAPTERS["kiro-cli"].parse(fixture("kiro-haiku.stdout"), "", 0)).toEqual({
    reportedModel: null,
    inputTokens: null,
    outputTokens: null,
    costUsd: null,
    providerError: null,
  });
});

test("claude's is_error or a non-zero exit without JSON is a provider error", () => {
  const refused = JSON.stringify({ type: "result", is_error: true, result: "model not found" });
  expect(ADAPTERS.claude.parse(refused, "", 1).providerError).toBe("model not found");
  const crashed = ADAPTERS.claude.parse("", "rate limited, try later", 1);
  expect(crashed.providerError).toBe("exit 1: rate limited, try later");
  expect(crashed.inputTokens).toBeNull();
  expect(ADAPTERS.claude.parse("plain text", "", 0)).toEqual({
    reportedModel: null,
    inputTokens: null,
    outputTokens: null,
    costUsd: null,
    providerError: null,
  });
});

test("opencode reports no usage and a non-zero exit as a provider error", () => {
  expect(ADAPTERS.opencode.parse("done", "", 0)).toEqual({
    reportedModel: null,
    inputTokens: null,
    outputTokens: null,
    costUsd: null,
    providerError: null,
  });
  expect(ADAPTERS.opencode.parse("", "quota exceeded", 1).providerError).toBe(
    "exit 1: quota exceeded",
  );
});

test("kiro's last runFinished event decides a provider error", () => {
  const finished = (status: string, finalText: string) =>
    JSON.stringify({ type: "runFinished", data: { status, finalText, sessionId: "s" } });
  expect(
    ADAPTERS["kiro-cli"].parse(`{"type":"text"}\n${finished("success", "ok")}`, "", 0)
      .providerError,
  ).toBeNull();
  expect(ADAPTERS["kiro-cli"].parse(finished("error", "unknown model"), "", 0).providerError).toBe(
    "unknown model",
  );
  expect(ADAPTERS["kiro-cli"].parse("", "boom", 3).providerError).toBe("exit 3: boom");
});
