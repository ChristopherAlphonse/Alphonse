import { afterAll, beforeAll, expect, test } from "bun:test";
import { inRoot, makeRoot, removeRoot, src } from "../../test/fixture.ts";

let root = "";
beforeAll(() => {
  root = makeRoot();
});
afterAll(() => removeRoot(root));

test("a killed job queue is an error, never an empty queue", () => {
  const run = inRoot(
    root,
    `import { queueRows } from ${src("tick/run/jobs.ts")};
     const killed = Bun.spawnSync(["sh", "-c", "kill -9 $$"]);
     Bun.spawnSync = () => killed;
     console.log(killed.exitCode, JSON.stringify(queueRows()));`,
  );
  expect(run.code).not.toBe(0);
  expect(run.err).toContain("job queue failed");
});
