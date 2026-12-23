import { afterAll, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const globals = globalThis as Record<string, unknown>;
// The panel's imports register window listeners and look up page elements while they load.
globals["window"] = { addEventListener: () => null, matchMedia: () => ({ matches: false }) };
globals["document"] = {
  addEventListener: () => null,
  getElementById: () => null,
  querySelector: () => null,
};
// The render modules import each other; loading file.ts first is an order that initialises them all.
await import("../render/file.ts");
const { JobView } = await import("../panel/job-view.tsx");
const { BOARD_DEFINITIONS } = await import("../board/boards.ts");
const { parseJobs } = await import("../store/payloads.ts");

afterAll(() => {
  delete globals["window"];
  delete globals["document"];
});

const FILE_NAME = /<div class="rn">(?<name>[^<]*)<\/div>/g;

function listedFiles(boardId: string, wireJob: object): (string | undefined)[] {
  const [job] = parseJobs([
    { id: "job-1", title: "Job", stage: "build", files: ["report.md", "spec.md"], ...wireJob },
  ]);
  const definition = BOARD_DEFINITIONS[boardId];
  if (!job || !definition) {
    throw new Error(`no job or definition for the ${boardId} board`);
  }
  const boardView = {
    definition: { ...definition, id: boardId, label: boardId },
    jobs: [job],
    openId: job.id,
    filter: "all" as const,
    zoomOverride: null,
    payloadSignature: "",
    session: "",
    builtInStages: definition.stages,
    proposal: null,
  };
  const html = renderToStaticMarkup(createElement(JobView, { job, boardView }));
  return [...html.matchAll(FILE_NAME)].map((match) => match.groups?.["name"]);
}

test("a job with a worktree lists only its own files, even when old data says it has a diff", () => {
  const files = listedFiles("build", { worktree: "/fixture/worktree", has_diff: true });
  expect(files).toEqual(["report.md", "spec.md"]);
});

test("a review job lists only its own files, even when old data says it has a diff", () => {
  const review = { base_ref: "main", head_ref: "feature", base: "a1", head: "b2" };
  const files = listedFiles("review", { stage: "review", review, has_diff: true });
  expect(files).toEqual(["report.md", "spec.md"]);
});
