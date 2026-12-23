import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HTTP } from "../../../lib/errors.ts";

type Reply = { status: number; base: string | null; text: string };

const GENERATED_DIFF = "changes.diff";
const SPEC_TEXT = "STATUS: READY\n\n# Spec\n";
const JOBS = [
  { board: "build", id: "build-1" },
  { board: "review", id: "review-1" },
] as const;

let root = "";
const replies = new Map<string, Reply>();

function writeJob(id: string, extra: object): void {
  const dir = join(root, ".planning", "alphonse", "jobs", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "spec.md"), SPEC_TEXT);
  writeFileSync(
    join(dir, "job.json"),
    JSON.stringify({
      id,
      title: id,
      stage: "build",
      round: 0,
      round_limit: 3,
      reviewers: [],
      polished: false,
      approvals: {},
      progress: [],
      stack: [],
      branch: null,
      worktree: null,
      commit: null,
      tip: null,
      started: "2024-01-01T00:00:00",
      ended: null,
      note: "",
      repo: null,
      ...extra,
    }),
  );
}

const jobRequests = ({ board, id }: (typeof JOBS)[number]) => [
  { name: `${id} list`, method: "GET", path: `/api/${board}/jobs` },
  { name: `${id} spec`, method: "GET", path: `/api/${board}/file?job=${id}&name=spec.md` },
  {
    name: `${id} read diff`,
    method: "GET",
    path: `/api/${board}/file?job=${id}&name=${GENERATED_DIFF}`,
  },
  {
    name: `${id} save diff`,
    method: "POST",
    path: `/api/${board}/save`,
    body: { id, name: GENERATED_DIFF, text: "x", base: "x" },
  },
];

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "board-job-files-"));
  const repo = join(root, "repo");
  mkdirSync(repo);
  writeJob("build-1", { worktree: repo, base_commit: "HEAD" });
  writeJob("review-1", {
    repo,
    review: { base: "HEAD", head: "HEAD", base_ref: "main", head_ref: "feature" },
  });

  const requests = JOBS.flatMap(jobRequests);
  const run = Bun.spawn([process.execPath, join(import.meta.dir, "drive.ts")], {
    cwd: root,
    env: { ...process.env, ALPHONSE_ROOT: root },
    stdin: new TextEncoder().encode(JSON.stringify(requests)),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
  ]);
  expect(await run.exited, err).toBe(0);
  const answers: Reply[] = JSON.parse(out);
  for (const [index, { name }] of requests.entries()) {
    const answer = answers[index];
    if (answer) {
      replies.set(name, answer);
    }
  }
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

test.each([...JOBS])("the $board board lists only the job's own files", ({ id }) => {
  const listed: unknown = JSON.parse(replies.get(`${id} list`)?.text ?? "null");
  expect(listed).toMatchObject([{ id, files: ["spec.md"] }]);
  expect(listed).not.toHaveProperty("0.has_diff");
});

test.each([...JOBS])("the $board board neither serves nor saves a generated diff", ({ id }) => {
  expect(replies.get(`${id} read diff`)?.status).toBe(HTTP.notFound);
  expect(replies.get(`${id} save diff`)?.status).toBe(HTTP.notFound);
});

test.each([...JOBS])("the $board board still serves the job's spec.md", ({ id }) => {
  expect(replies.get(`${id} spec`)).toMatchObject({ status: HTTP.ok, text: SPEC_TEXT });
});
