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
