import { expect, test } from "bun:test";
import { nameFrom } from "../client/agent.ts";

test("names the nearest agent among the programs above us", () => {
  expect(nameFrom(["zsh", "claude", "zsh"])).toBe("Claude Code");
  expect(nameFrom(["zsh", "kiro-cli-chat", "kiro-cli", "WezTerm"])).toBe("Kiro");
  expect(nameFrom(["sh", "opencode", "zsh"])).toBe("OpenCode");
});

test("an agent nearer to us wins over one further up", () => {
  expect(nameFrom(["opencode", "zsh", "claude"])).toBe("OpenCode");
});

test("no agent in the chain gives no name", () => {
  expect(nameFrom(["zsh", "tmux", "WezTerm"])).toBeUndefined();
});
