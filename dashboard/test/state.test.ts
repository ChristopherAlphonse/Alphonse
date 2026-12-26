import { afterEach, expect, test } from "bun:test";
import type { BoardDefinition, BoardView, Job } from "../store/types.ts";
import {
  currentJob,
  currentView,
  editorKeyFor,
  isFinished,
  isVisible,
  jobPlace,
  needsHumanCount,
  state,
} from "../store/state.ts";

const needs = { action: "a", fileSummary: "f", why: "w", todo: "t" };

function job(id: string, stage: string, { waiting = false } = {}): Job {
  const fields = {
    id,
    title: id,
    stage,
    reviewers: [],
    stack: [],
    stageSkill: "",
    branch: null,
    worktree: null,
    note: "",
    report: {},
    reviews: {},
    files: [],
  };
  return waiting
    ? { ...fields, needs, needsHuman: true }
    : { ...fields, needs: null, needsHuman: false };
}

const definition: BoardDefinition = {
  id: "main",
  label: "Main",
  blurb: "",
  icon: "",
  stages: [],
  lane: "",
  columns: 1,
  homeStage: "",
  doneLabel: "",
  intro: "",
  kind: "",
  stats: () => [],
  place: () => null,
  humanActionPath: () => "",
  statusBits: () => [],
};

function view(
  jobs: Job[],
  filter: BoardView["filter"] = "all",
  openId: string | null = null,
): BoardView {
  return {
    definition,
    jobs,
    filter,
    openId,
    zoomOverride: null,
    payloadSignature: "",
    session: "",
    builtInStages: [],
    proposal: null,
  };
}

afterEach(() => {
  state.viewsByBoardId.clear();
  state.activeBoardId = null;
});

test("isFinished is true only for ready and rejected", () => {
  expect(isFinished(job("a", "ready"))).toBe(true);
  expect(isFinished(job("a", "rejected"))).toBe(true);
  expect(isFinished(job("a", "build"))).toBe(false);
});

test("isVisible applies the board filter", () => {
  const waiting = job("w", "build", { waiting: true });
  const done = job("d", "ready");
  const running = job("r", "build");
  expect([waiting, done, running].map((item) => isVisible(view([], "needs"), item))).toEqual([
    true,
    false,
    false,
  ]);
  expect([waiting, done, running].map((item) => isVisible(view([], "done"), item))).toEqual([
    false,
    true,
    false,
  ]);
  expect([waiting, done, running].map((item) => isVisible(view([], "all"), item))).toEqual([
    true,
    true,
    true,
  ]);
});

test("needsHumanCount counts jobs that carry a needs record", () => {
  expect(needsHumanCount(view([]))).toBe(0);
  const waiting = { waiting: true };
  expect(
    needsHumanCount(view([job("a", "x", waiting), job("b", "x"), job("c", "x", waiting)])),
  ).toBe(2);
});

test("currentView throws when no board is active or the id is unknown", () => {
  expect(() => currentView()).toThrow("no active board");
  state.activeBoardId = "missing";
  expect(() => currentView()).toThrow("unknown active board: missing");
});

test("currentJob finds the open job of the active board", () => {
  const first = job("one", "build");
  const second = job("two", "build");
  state.viewsByBoardId.set("main", view([first, second], "all", "two"));
  state.activeBoardId = "main";
  expect(currentView().openId).toBe("two");
  expect(currentJob()).toBe(second);
  state.viewsByBoardId.set("main", view([first], "all", "gone"));
  expect(currentJob()).toBeUndefined();
});

test("jobPlace names the board and the column a job shows in, not its internal stage", () => {
  const stages = [
    { id: "build", label: "Feature", blurb: "" },
    { id: "ready", label: "Ready", blurb: "" },
  ];
  const board = { ...definition, label: "Feature", stages, homeStage: "build" };
  state.viewsByBoardId.set("main", {
    ...view([job("checking", "gate"), job("fixing", "repair"), job("done", "ready")]),
    definition: board,
  });
  expect(jobPlace("checking")).toEqual({ board: "Feature", column: "Feature" });
  expect(jobPlace("fixing")).toEqual({ board: "Feature", column: "Feature" });
  expect(jobPlace("done")).toEqual({ board: "Feature", column: "Ready" });
  expect(jobPlace("unknown")).toBeNull();
});

test("editorKeyFor joins board, job and file with slashes", () => {
  expect(editorKeyFor("b", "j", "spec.md")).toBe("b/j/spec.md");
});
