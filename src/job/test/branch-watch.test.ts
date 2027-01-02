import { expect, test } from "bun:test";
import { strayChanges } from "../repo/branch-watch.ts";

const JOB = "feature/J-1";
const before = new Map([
  ["HEAD", "refs/heads/posix"],
  ["refs/heads/main", "1111111aaaa"],
  ["refs/heads/posix", "2222222aaaa"],
  [`refs/heads/${JOB}`, "2222222aaaa"],
]);
const after = (changes: Record<string, string>) => new Map([...before, ...Object.entries(changes)]);

test("a job may commit to its own branch, and the board may land it on the target", () => {
  const landed = after({
    [`refs/heads/${JOB}`]: "3333333aaaa",
    "refs/heads/posix": "3333333aaaa",
  });
  expect(strayChanges(before, landed, [JOB])).toEqual([]);
});

test("a checkout switched to a job's own branch is reported too, because Alphonse never does that", () => {
  expect(strayChanges(before, after({ HEAD: `refs/heads/${JOB}` }), [JOB])).toEqual([
    "the checkout went from posix to feature/J-1",
  ]);
});

test("a deleted branch is reported while another job has no branch yet", () => {
  const changed = after({});
  changed.delete("refs/heads/main");
  expect(strayChanges(before, changed, [JOB, "feature/NOT-MADE-1"])).toEqual([
    "branch main was deleted",
  ]);
});

test("any other branch that moves, appears or goes, and a switched checkout, is reported", () => {
  const changed = after({
    HEAD: "refs/heads/main",
    "refs/heads/posix": "4444444aaaa",
    "refs/heads/feature/Q-1": "4444444aaaa",
  });
  changed.delete("refs/heads/main");
  expect(strayChanges(before, changed, [JOB])).toEqual([
    "the checkout went from posix to main",
    "branch main was deleted",
    "branch posix moved from 2222222 to 4444444",
    "branch feature/Q-1 appeared",
  ]);
});
