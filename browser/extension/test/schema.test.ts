import { describe, expect, test } from "bun:test";
// @ts-expect-error plain JS module shared with the extension
import { parseCommand } from ".././schema.js";

describe("bridge command schema", () => {
  test("accepts every command the CLI sends", () => {
    for (const message of [
      { id: 1, op: "tabs" },
      { id: 9, op: "rules" },
      { id: 2, op: "open" },
      { id: 3, op: "close", tab: "42" },
      { id: 4, op: "handoff", tab: "42", message: "log in please" },
      { id: 5, op: "handoffEnd", tab: "42" },
      { id: 6, op: "handoffStatus", tab: "42" },
      { id: 7, op: "cdp", tab: "42", method: "Page.navigate", params: { url: "https://a.test" } },
      {
        id: 10,
        op: "handoff",
        tab: "42",
        message: "log in",
        agent: "Kiro",
        untilGone: 'input[type="password"]',
        untilUrl: "/dashboard",
      },
      { id: 11, op: "intent", tab: "42", action: "click", target: "#save" },
      { id: 12, op: "intent", tab: "42", action: "press Enter" },
    ]) {
      expect(parseCommand(message)).toMatchObject(message);
    }
    expect(
      parseCommand({ id: 8, op: "cdp", tab: "1", method: "Page.captureScreenshot" }).params,
    ).toEqual({});
  });

  test("refuses anything else", () => {
    for (const message of [
      null,
      "tabs",
      { op: "tabs" },
      { id: "1", op: "tabs" },
      { id: 1, op: "shell" },
      { id: 1, op: "tabs", extra: true },
      { id: 1, op: "close" },
      { id: 1, op: "close", tab: "1; rm -rf /" },
      { id: 1, op: "close", tab: 42 },
      { id: 1, op: "intent", tab: "1" },
      { id: 1, op: "intent", tab: "1", action: "click\nforged line" },
      { id: 1, op: "intent", tab: "1", action: "x".repeat(121) },
      { id: 1, op: "handoff", tab: "1", message: "x", untilGone: "" },
      { id: 1, op: "cdp", tab: "1", params: {} },
      { id: 1, op: "cdp", tab: "1", method: "page navigate" },
      { id: 1, op: "cdp", tab: "1", method: "Page.navigate", params: [] },
      {
        id: 1,
        op: "cdp",
        tab: "1",
        method: "Page.navigate",
        params: { text: "x".repeat(1_000_001) },
      },
      { id: 1, op: "handoff", tab: "1", message: "x".repeat(501) },
      JSON.parse('{"id":1,"op":"tabs","__proto__":{"admin":true}}'),
    ]) {
      expect(() => parseCommand(message)).toThrow(/^refused:/);
    }
  });
});
