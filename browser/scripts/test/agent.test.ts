import { expect, test } from "bun:test";
import { nameFrom } from "../client/agent.ts";

test("names Kiro when it is among the programs above us", () => {
  expect(nameFrom(["zsh", "kiro-cli-chat", "kiro-cli", "WezTerm"])).toBe("Kiro");
  expect(nameFrom(["sh", "zsh", "kiro-cli"])).toBe("Kiro");
});

test("no agent in the chain gives no name", () => {
  expect(nameFrom(["zsh", "tmux", "WezTerm"])).toBeUndefined();
});
