import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gauge, summary } from "../../bin/status.ts";

test("the gauge shows the percentage and nudges past the limit", () => {
  expect(gauge(40_000, {})).toBe("ctx 20%");
  expect(gauge(120_000, {})).toContain("ctx 60% - /clear");
  expect(gauge(120_000, { compact_window: 1_000_000 })).toBe("ctx 12%");
  expect(gauge(120_000, { compact_at: 80 })).toBe("ctx 60%");
});

test("the claude status line reads the last request's size from the transcript tail", () => {
  const root = mkdtempSync(join(tmpdir(), "alphonse-status-"));
  mkdirSync(join(root, ".planning", "alphonse"), { recursive: true });
  const transcript = join(root, "t.jsonl");
  const usage = (n: number) =>
    JSON.stringify({ message: { usage: { input_tokens: n, cache_read_input_tokens: n } } });
  writeFileSync(transcript, `${usage(1)}\n${usage(50_000)}\n{"no":"usage"}\n{half`);
  const r = Bun.spawnSync(
    [process.execPath, join(import.meta.dir, "..", "..", "bin", "status.ts"), "--claude"],
    {
      stdin: new TextEncoder().encode(JSON.stringify({ cwd: root, transcript_path: transcript })),
    },
  );
  expect(r.stdout.toString().trim()).toBe(
    "alphonse: idle | ctx 50% - /clear to restart; open jobs reload from the handoff",
  );
});

test("summary lists two active jobs, then counts the rest", () => {
  const jobs = [
    { id: "a", stage: "build", round: 2, progress: [3, 7] },
    { id: "b", stage: "review", round: 1, progress: [0, 0] },
    { id: "c", stage: "spec", round: 0 },
    { id: "d", stage: "needs-human" },
    { id: "e", stage: "ready" },
    { id: "f", stage: "rejected" },
  ];
  expect(summary(jobs)).toBe(
    "alphonse: a build r2 3/7 | b review r1 | +1 more | 1 need you | 1 ready",
  );
  expect(summary([])).toBe("alphonse: idle");
});
