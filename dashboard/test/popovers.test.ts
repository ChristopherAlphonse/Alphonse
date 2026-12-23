import { beforeEach, expect, test } from "bun:test";
import { isOpen, popovers, type PopoverName } from "@/lib/popovers.ts";

const NAMES: PopoverName[] = ["runs", "worktrees", "sync"];
const openOnes = (): PopoverName[] => NAMES.filter(isOpen);

beforeEach(() => {
  for (const name of openOnes()) {
    if (name === "runs") {
      popovers.closeRuns();
    } else if (name === "worktrees") {
      popovers.toggleWorktrees();
    } else {
      popovers.toggleSync();
    }
  }
});

test("Sessions closes Worktrees and Sync when it opens, and only itself when it closes", () => {
  popovers.toggleWorktrees();
  popovers.toggleRuns();
  expect(openOnes()).toEqual(["runs"]);
  popovers.toggleWorktrees();
  expect(openOnes()).toEqual(["runs", "worktrees"]);
  popovers.toggleRuns();
  expect(openOnes()).toEqual(["worktrees"]);
});

test("Compact shares the top-right corner, so it and Worktrees or Sync close each other", () => {
  popovers.toggleCompact();
  expect(isOpen("compact")).toBe(true);
  popovers.toggleWorktrees();
  expect(isOpen("compact")).toBe(false);
  popovers.toggleCompact();
  expect([isOpen("compact"), isOpen("worktrees")]).toEqual([true, false]);
  popovers.openSync();
  expect([isOpen("compact"), isOpen("sync")]).toEqual([false, true]);
  popovers.toggleSync();
});

test("Worktrees and Sync close each other but leave Sessions open", () => {
  popovers.toggleRuns();
  popovers.toggleSync();
  expect(openOnes()).toEqual(["runs", "sync"]);
  popovers.toggleWorktrees();
  expect(openOnes()).toEqual(["runs", "worktrees"]);
  popovers.openSync();
  expect(openOnes()).toEqual(["runs", "sync"]);
  popovers.openSync();
  expect(openOnes()).toEqual(["runs", "sync"]);
});
