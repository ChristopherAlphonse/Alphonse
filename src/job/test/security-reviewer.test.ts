import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  job as jobCli,
  jobDir,
  makeRoot,
  patchJob,
  readJob,
  removeRoot,
} from "../commands/test/fixture.ts";
import { answer, inRoot, src } from "../../tick/test/fixture.ts";

const WITH_SECURITY = ["code", "qa", "test", "security"];
const OLD_REVIEWERS = ["code", "qa", "test"];
let root = "";

const git = (...args: string[]) => Bun.spawnSync(["git", ...args], { cwd: root });

function branch(name: string, files: string[]): void {
  git("switch", "-q", "-c", name, "main");
  mkdirSync(join(root, "src"), { recursive: true });
  for (const file of files) {
    writeFileSync(join(root, file), "export const added = true;\n");
    git("add", file);
  }
  git("commit", "-qm", name);
  git("switch", "-q", "main");
}

function job(...args: string[]): string {
  const { code, out, err } = jobCli(root, args);
  expect(`${args.join(" ")}: ${code} ${err}`).toBe(`${args.join(" ")}: 0 `);
  return out.trim();
}

function reviewAt(id: string, head: string): void {
  job("create", id, `Review ${id}`, "--review", "main", head);
  writeFileSync(join(jobDir(root, id), "scope.md"), "STATUS: READY\n");
  job("advance", id, "review");
}

function writeReviews(id: string, reviewers: string[]): void {
  const dir = join(jobDir(root, id), "round-1");
  mkdirSync(dir, { recursive: true });
  for (const reviewer of reviewers) {
    writeFileSync(join(dir, `review-${reviewer}.md`), "STATUS: DONE\nVERDICT: PASS\n");
  }
}

const jobHint = (id: string): string =>
  answer(
    inRoot(
      root,
      `import { hintParts } from ${src("job/logic/hint.ts")};
       import { loadJob } from ${src("job/state.ts")};
       console.log(JSON.stringify(hintParts(loadJob(${JSON.stringify(id)})).job));`,
    ),
  );

beforeAll(() => {
  root = makeRoot();
  branch("plain", ["src/report.ts"]);
  branch("touches-auth", ["src/auth.ts", "src/report.ts"]);
  branch(
    "much-auth",
    ["a", "b", "c", "d", "e", "f"].map((name) => `src/auth-${name}.ts`),
  );
});
afterAll(() => removeRoot(root));

test("only a review of a diff starts with the security reviewer", () => {
  job("create", "sr-diff", "Review", "--review", "main", "plain");
  job("create", "sr-inv", "Look into it", "--investigate");
  job("create", "sr-build", "Build it", "--quick");
  expect(readJob(root, "sr-diff").reviewers).toEqual(WITH_SECURITY);
  expect(readJob(root, "sr-inv").reviewers).toEqual(OLD_REVIEWERS);
  expect(readJob(root, "sr-build").reviewers).toEqual(OLD_REVIEWERS);
});

test("route keeps security on a diff review and never lists it twice", () => {
  expect(job("route", "sr-diff", "architecture")).toBe("code,qa,test,security,architecture");
  expect(job("route", "sr-diff", "security")).toBe("code,qa,test,security");
  expect(job("route", "sr-diff", "")).toBe("code,qa,test,security");
  expect(job("route", "sr-inv", "architecture")).toBe("code,qa,test,architecture");
});

test("a diff review cannot leave the review stage without its security review", () => {
  reviewAt("sr-gate", "plain");
  writeReviews("sr-gate", OLD_REVIEWERS);
  const refused = jobCli(root, ["advance", "sr-gate", "reconcile"]);
  expect(refused.code).not.toBe(0);
  expect(refused.err).toContain("missing reviews: security");
  writeReviews("sr-gate", ["security"]);
  job("advance", "sr-gate", "reconcile");
  expect(readJob(root, "sr-gate").stage).toBe("reconcile");
});

test("a job saved with the old three reviewers finishes with them, and route adds security", () => {
  reviewAt("sr-old", "touches-auth");
  patchJob(root, "sr-old", { reviewers: OLD_REVIEWERS });
  expect(jobHint("sr-old")).not.toContain("review-security.md");
  expect(jobHint("sr-old")).not.toContain("deep trace");
  writeReviews("sr-old", OLD_REVIEWERS);
  job("advance", "sr-old", "reconcile");
  expect(job("route", "sr-old", "")).toBe("code,qa,test,security");
});

test("the hint asks for the deep trace only when the diff has sensitive paths, and names them", () => {
  reviewAt("sr-light", "plain");
  const light = jobHint("sr-light");
  expect(light).toContain("round-1/review-security.md");
  expect(light).not.toContain("sensitive paths");
  reviewAt("sr-deep", "touches-auth");
  const deep = jobHint("sr-deep");
  expect(deep).toContain("sensitive paths in the diff (src/auth.ts): the security role also does");
  expect(deep).not.toContain("job route");
  reviewAt("sr-many", "much-auth");
  expect(jobHint("sr-many")).toContain("src/auth-e.ts and 1 more)");
});
