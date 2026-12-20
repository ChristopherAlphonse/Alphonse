import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audit, auditLine, now } from ".././time.ts";

test("now is UTC to the second", () => {
  expect(now()).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
});

test("an audit line keeps its fixed key order and spaced separators", () => {
  expect(auditLine("agent", "advance", "j1", "spec", "2026-12-05T10:00:00Z")).toBe(
    '{"ts": "2026-12-05T10:00:00Z", "actor": "agent", "action": "advance", "job": "j1", "detail": "spec"}\n',
  );
});

test("audit appends lines and creates the folder", () => {
  const state = join(mkdtempSync(join(tmpdir(), "audit-test-")), "state");
  audit(state, "human", "approve", "j1", "x");
  audit(state, "agent", "note");
  const lines = readFileSync(join(state, "audit.log"), "utf8").trim().split("\n");
  expect(lines).toHaveLength(2);
  expect(JSON.parse(lines[1] ?? "")).toMatchObject({
    actor: "agent",
    action: "note",
    job: "",
    detail: "",
  });
});
