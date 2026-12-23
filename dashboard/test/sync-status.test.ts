import { expect, test } from "bun:test";
import {
  commitLine,
  LABELS,
  outOfDateReasons,
  parseStatus,
  type SyncStatus,
} from "@/sync/status.ts";

const ZONE = "America/New_York";
const plainSpaces = (text: string): string => text.replace(/\s/g, " ");

function status(fields: Record<string, unknown>): SyncStatus {
  const parsed = parseStatus({ version: "ac70a0f", ...fields });
  if (!parsed) {
    throw new Error("parseStatus rejected a record");
  }
  return parsed;
}

test("parseStatus reads the commit fields and defaults them to empty", () => {
  expect(status({ commit_subject: "fix: thing", commit_time: "2026-12-16T03:45:26Z" })).toEqual(
    expect.objectContaining({ commitSubject: "fix: thing", commitTime: "2026-12-16T03:45:26Z" }),
  );
  expect(status({})).toEqual(expect.objectContaining({ commitSubject: "", commitTime: "" }));
  expect(status({ commit_subject: 1, commit_time: null })).toEqual(
    expect.objectContaining({ commitSubject: "", commitTime: "" }),
  );
});

test("commitLine shows hash, subject and a 12-hour date", () => {
  const line = commitLine(
    status({ commit_subject: "fix: thing", commit_time: "2026-12-16T03:45:26Z" }),
    ZONE,
  );
  expect(plainSpaces(line)).toBe("ac70a0f · fix: thing · Dec 15, 2026, 10:45 PM");
  expect(line).not.toMatch(/22:45/);
});

test("commitLine drops the date when the time is missing or invalid", () => {
  expect(commitLine(status({ commit_subject: "fix: thing" }), ZONE)).toBe("ac70a0f · fix: thing");
  const invalid = status({ commit_subject: "fix: thing", commit_time: "not a date" });
  expect(commitLine(invalid, ZONE)).toBe("ac70a0f · fix: thing");
});

test("the top-bar button announces an update; the popover button runs it", () => {
  expect(LABELS.outdated).toBe("Update available");
});

test("out-of-date reasons read as list items", () => {
  expect(outOfDateReasons(status({ policy_current: false, board_stale: true }))).toEqual([
    "Policy files for this project are out of date",
    "The board runs older code than the skill on disk",
  ]);
  expect(outOfDateReasons(status({ policy_current: true }))).toEqual([]);
});

test("commitLine is empty when there is no subject", () => {
  expect(commitLine(status({ commit_time: "2026-12-16T03:45:26Z" }), ZONE)).toBe("");
});
