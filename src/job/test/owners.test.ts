import { expect, test } from "bun:test";
import { exeName } from ".././owners.ts";

test("exeName strips folders, quotes and .exe", () => {
  expect(exeName("/usr/local/bin/claude --flag")).toBe("claude");
  expect(exeName('"C:\\Program Files\\kiro.exe" chat')).toBe("kiro");
  expect(exeName("")).toBe("");
});
