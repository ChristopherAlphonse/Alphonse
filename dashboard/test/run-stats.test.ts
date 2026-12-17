import { expect, test } from "bun:test";
import { toolMixLines } from "@/board/runs/stats.tsx";
import { parseRun, steps } from "@/board/sessions-data.ts";

test("a run with no compaction shows no tool mix", () => {
  expect(toolMixLines([{ Read: 3 }])).toEqual([]);
});

test("the tool mix names each segment around a compaction, busiest tool first", () => {
  expect(toolMixLines([{ Grep: 1, Read: 4 }, {}, { Edit: 2 }])).toEqual([
    "Before compaction: Read 4, Grep 1",
    "After compaction 1: no tools",
    "After compaction 2: Edit 2",
  ]);
});

test("a compaction is its own row and never closes an open tool call", () => {
  const run = parseRun({
    compactions: 1,
    toolMix: [{ Read: 1 }, {}],
    events: [
      { agent: "main", kind: "tool", title: "Read", body: "{}", ref: "t1" },
      { agent: "main", kind: "compact", title: "auto", body: "29141 → 3843 tokens" },
      { agent: "main", kind: "result", title: "", body: "file text", ref: "t1" },
    ],
  });
  expect(run?.compactions).toBe(1);
  expect(run?.toolMix).toEqual([{ Read: 1 }, {}]);
  const list = steps(run?.events ?? []);
  expect(list.map((step) => step.text?.kind ?? step.call?.title)).toEqual(["Read", "compact"]);
  expect(list[0]?.output?.body).toBe("file text");
});
