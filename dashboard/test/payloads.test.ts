import { expect, test } from "bun:test";
import {
  isRecord,
  isStringArray,
  parseAskResponse,
  parseBoards,
  parseChatTurns,
  parseEngines,
  parseFeatureFlags,
  parseJobs,
  parseJson,
  parseStages,
  refusalReason,
} from "../store/payloads.ts";

const minimalJob = { id: "j1", title: "Title", stage: "build" };

test("isRecord rejects null, arrays and primitives", () => {
  expect(isRecord({})).toBe(true);
  expect([null, [], "x", 1, undefined].some(isRecord)).toBe(false);
});

test("isStringArray needs every item to be a string", () => {
  expect(isStringArray([])).toBe(true);
  expect(isStringArray(["a"])).toBe(true);
  expect(isStringArray(["a", 1])).toBe(false);
  expect(isStringArray("a")).toBe(false);
});

test("parseJson names the label when the text is not JSON", () => {
  expect(parseJson('{"a":1}', "x")).toEqual({ a: 1 });
  expect(() => parseJson("{", "jobs")).toThrow("jobs: invalid JSON");
});

test("refusalReason reads the error field and never throws", async () => {
  expect(await refusalReason(Response.json({ error: "nope" }))).toBe("nope");
  expect(await refusalReason(Response.json({ error: 5 }))).toBe("");
  expect(await refusalReason(Response.json(["x"]))).toBe("");
  expect(await refusalReason(new Response("not json"))).toBe("");
});

test("parseJobs fills defaults for a minimal job without needs", () => {
  const [parsed] = parseJobs([minimalJob]);
  expect(parsed).toMatchObject({
    id: "j1",
    stage: "build",
    reviewers: [],
    stack: [],
    files: [],
    report: {},
    reviews: {},
    activity: [],
    stageSkill: "",
    note: "",
    branch: null,
    worktree: null,
    repo: null,
    commit: null,
    needs: null,
    needsHuman: false,
  });
  expect(parsed?.round).toBeUndefined();
  expect(parsed?.progress).toBeUndefined();
});

test("parseJobs maps snake_case wire fields and marks a job that needs a human", () => {
  const [parsed] = parseJobs([
    {
      ...minimalJob,
      round: 2,
      round_limit: 5,
      stage_skill: "swe",
      parked_from: "build",
      progress: [1, 4],
      gate: "FAIL",
      can_approve: true,
      can_post: false,
      post_state: "draft",
      review_job: "rj",
      review: { base_ref: "main", head_ref: "feat", base: "a1", head: "b2" },
      activity: [{ ts: "t", text: "did it" }],
      report: { FINDINGS: "f", OTHER: "dropped" },
      reviews: { alice: "PASS", bob: "CHANGES", carol: "MAYBE" },
      needs: { action: "approve", files: "2 files", why: "w", todo: "t" },
    },
  ]);
  expect(parsed).toMatchObject({
    round: 2,
    roundLimit: 5,
    stageSkill: "swe",
    parkedFrom: "build",
    progress: [1, 4],
    gate: "FAIL",
    canApprove: true,
    canPost: false,
    postState: "draft",
    reviewJob: "rj",
    review: { baseRef: "main", headRef: "feat", base: "a1", head: "b2" },
    activity: [{ ts: "t", text: "did it" }],
    report: { FINDINGS: "f" },
    reviews: { alice: "PASS", bob: "CHANGES", carol: null },
    needs: { action: "approve", fileSummary: "2 files", why: "w", todo: "t" },
    needsHuman: true,
  });
});

test("parseJobs keeps what a job spent, and nothing when no run reported any", () => {
  const spentOf = (spent: string | null) => parseJobs([{ ...minimalJob, spent }])[0]?.spent;
  expect(spentOf("$0.43")).toBe("$0.43");
  expect(spentOf(null)).toBeUndefined();
});

test("parseJobs treats an unknown gate value as no gate", () => {
  expect(parseJobs([{ ...minimalJob, gate: "MAYBE" }])[0]?.gate).toBeUndefined();
});

test("parseJobs rejects bad shapes with a path to the field", () => {
  expect(() => parseJobs({})).toThrow("jobs: expected a list");
  expect(() => parseJobs([null])).toThrow("job: expected an object");
  expect(() => parseJobs([{ ...minimalJob, id: 3 }])).toThrow("job.id: expected a string");
  expect(() => parseJobs([{ ...minimalJob, round: "2" }])).toThrow("job.round: expected a number");
  expect(() => parseJobs([{ ...minimalJob, round: Number.NaN }])).toThrow("job.round");
  expect(() => parseJobs([{ ...minimalJob, progress: [1] }])).toThrow("job.progress");
  expect(() => parseJobs([{ ...minimalJob, progress: [1, "2"] }])).toThrow("job.progress");
  expect(() => parseJobs([{ ...minimalJob, can_approve: "yes" }])).toThrow("job.can_approve");
  expect(() => parseJobs([{ ...minimalJob, stack: [1] }])).toThrow("job.stack: expected a list");
  expect(() => parseJobs([{ ...minimalJob, activity: {} }])).toThrow(
    "job.activity: expected a list",
  );
  expect(() => parseJobs([{ ...minimalJob, activity: [{ ts: "t" }] }])).toThrow(
    "job.activity[0].text",
  );
  expect(() => parseJobs([{ ...minimalJob, needs: { action: "a" } }])).toThrow("job.needs.files");
  expect(() => parseJobs([{ ...minimalJob, briefs: { a: 1 } }])).toThrow("job.briefs.a");
});

test("parseStages reads order, custom stages and an optional proposal", () => {
  const parsed = parseStages({
    order: ["a", "b"],
    custom: { x: { label: "X", blurb: "b" } },
    proposal: { ops: ["move"], order: { main: ["b", "a"] }, changed: ["a"], stale: true },
  });
  expect(parsed).toEqual({
    stageOrder: ["a", "b"],
    customStages: { x: { label: "X", blurb: "b" } },
    proposal: {
      operations: ["move"],
      stageOrderByBoard: { main: ["b", "a"] },
      changedStageIds: ["a"],
      isStale: true,
    },
  });
  expect(parseStages({ order: [], custom: {} }).proposal).toBeNull();
  expect(parseStages({ order: [], custom: {}, proposal: { order: {} } }).proposal?.isStale).toBe(
    false,
  );
  expect(() => parseStages({ order: [], custom: { x: { label: "X" } } })).toThrow(
    "stages.custom.x.blurb",
  );
  expect(() => parseStages([])).toThrow("stages: expected an object");
});

test("parseBoards and parseEngines validate their entries", () => {
  expect(parseBoards([{ id: "a", label: "A" }])).toEqual([{ id: "a", label: "A" }]);
  expect(() => parseBoards([{ id: "a" }])).toThrow("boards[0].label");
  expect(() => parseBoards("x")).toThrow("boards: expected a list");
  expect(parseEngines({ claude: ["m1"], kiro: [] })).toEqual({ claude: ["m1"], kiro: [] });
  expect(() => parseEngines({ claude: "m1" })).toThrow("engines.claude");
});

test("parseChatTurns defaults missing text and keeps only known modes", () => {
  expect(
    parseChatTurns([
      { question: "q" },
      { board: "b", job: "j", answer: "a", error: "e", mode: "act" },
    ]),
  ).toEqual([
    { board: "", job: "", question: "q", answer: "", error: "" },
    { board: "b", job: "j", question: "", answer: "a", error: "e", mode: "act" },
  ]);
  expect(parseChatTurns([{ mode: "weird" }])[0]).not.toHaveProperty("mode");
  expect(() => parseChatTurns([{ question: 1 }])).toThrow("chat[0].question");
});

test("parseFeatureFlags defaults mermaid to off", () => {
  expect(parseFeatureFlags({})).toEqual({ mermaid: false });
  expect(parseFeatureFlags({ mermaid: true })).toEqual({ mermaid: true });
  expect(() => parseFeatureFlags({ mermaid: "on" })).toThrow("features.mermaid");
});

test("parseAskResponse maps wire names and ignores a non-numeric context_pct", () => {
  expect(
    parseAskResponse({ answer: "a", session: "s", act_until: "t", model: "m", context_pct: 40 }),
  ).toEqual({
    answer: "a",
    session: "s",
    actUntil: "t",
    model: "m",
    contextPct: 40,
    error: undefined,
  });
  expect(parseAskResponse({ context_pct: "40" }).contextPct).toBeUndefined();
  expect(() => parseAskResponse({ answer: 1 })).toThrow("ask response.answer");
});
