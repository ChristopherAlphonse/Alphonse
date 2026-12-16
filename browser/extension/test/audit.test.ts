import { describe, expect, test } from "bun:test";
// @ts-expect-error plain JS module shared with the extension
import { AUDIT_MAX, appendAudit, hostOf } from ".././audit.js";

const entry = (at: number, action = "Runtime.evaluate") => ({
  at,
  action,
  site: "a.test",
  outcome: "allowed",
});

describe("activity log", () => {
  test("merges quick repeats into one counted line", () => {
    const log = [entry(0), entry(1000), entry(2000)].reduce(appendAudit, [] as unknown[]);
    expect(log).toEqual([{ ...entry(2000), count: 3 }]);
  });
  test("starts a new line for a different action or after a pause", () => {
    const log = [entry(0), entry(100, "Page.navigate"), entry(60_000, "Page.navigate")].reduce(
      appendAudit,
      [] as unknown[],
    );
    expect(log).toMatchObject([{ count: 1 }, { count: 1 }, { count: 1 }]);
  });
  test("keeps only the newest lines, and survives a broken stored value", () => {
    const many = Array.from({ length: AUDIT_MAX + 5 }, (_, index) =>
      entry(index * 10_000, `a${index}`),
    );
    expect(many.reduce(appendAudit, "broken")).toHaveLength(AUDIT_MAX);
  });
  test("names the site by host, or the scheme for pages without one", () => {
    expect(hostOf("https://mail.a.test/x?token=1")).toBe("mail.a.test");
    expect(hostOf("data:text/html,x")).toBe("data:");
    expect(hostOf("not a url")).toBe("");
  });
});

describe("activity log by command", () => {
  const command = (at: number, action: string, tab = "5") => ({
    at,
    action,
    site: "a.test",
    outcome: "allowed",
    tab,
    intent: true,
  });
  const step = (at: number, tab = "5", outcome = "allowed") => ({
    at,
    action: "Runtime.evaluate",
    site: "a.test",
    outcome,
    tab,
    step: true,
  });

  test("one line per command, naming what it acted on, with its protocol calls folded in", () => {
    const log = [
      command(0, 'click button "Sign in"'),
      step(10),
      step(20),
      step(30),
      command(1000, 'type 3 characters into input[email] "Email"'),
      step(1010),
    ].reduce(appendAudit, [] as unknown[]);
    expect(log).toMatchObject([
      { action: 'click button "Sign in"', steps: 3, count: 1 },
      { action: 'type 3 characters into input[email] "Email"', steps: 1, count: 1 },
    ]);
  });

  test("a refused call, another tab's call, or a raw call after a long pause gets its own line", () => {
    const log = [
      command(0, "click button"),
      step(10, "5", "blocked"),
      step(20, "6"),
      step(120_000),
    ].reduce(appendAudit, [] as unknown[]);
    expect(log).toHaveLength(4);
  });

  test("the same command repeated quickly shows once with a count", () => {
    const log = [command(0, "scroll down"), command(1000, "scroll down")].reduce(
      appendAudit,
      [] as unknown[],
    );
    expect(log).toMatchObject([{ action: "scroll down", count: 2 }]);
  });
});
