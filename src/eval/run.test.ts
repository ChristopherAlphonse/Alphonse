import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeBin } from "./fixtures/fake-bin.ts";
import { EVALS } from "./paths.ts";
import { runOnce } from "./run.ts";
import { CLIS, readTask, taskNames } from "./task.ts";

const bin = fakeBin();
const systemTmp = tmpdir();
const evalTmp = realpathSync(mkdtempSync(join(systemTmp, "eval-run-")));
process.env["TMPDIR"] = evalTmp;
afterAll(() => {
  process.env["TMPDIR"] = systemTmp;
  rmSync(bin, { recursive: true, force: true });
  rmSync(evalTmp, { recursive: true, force: true });
});

const LONG = 60_000;
const env = (mode: string, task: string) => ({
  ...process.env,
  PATH: `${bin}:${process.env["PATH"] ?? ""}`,
  FAKE_CLI_MODE: mode,
  FAKE_CLI_SOLUTION: join(EVALS, task, "solution"),
});
const leftovers = () => readdirSync(tmpdir()).filter((f) => f.startsWith("alphonse-eval-"));

test.each(taskNames(EVALS))(
  "%s: the known solution passes the hidden tests and the untouched repo fails them",
  async (name) => {
    const task = readTask(EVALS, name);
    const solved = await runOnce(task, "claude", "haiku", env("solve", name));
    expect(solved.error).toBeNull();
    expect(solved.forbidden).toEqual([]);
    expect(solved.outcome).toBe("pass");
    const untouched = await runOnce(task, "claude", "haiku", env("noop", name));
    expect(untouched.hiddenExitCode).not.toBe(0);
    expect(untouched.outcome).toBe("fail");
  },
  LONG,
);

test.each(CLIS.filter((c) => c !== "claude"))(
  "%s: the solution passes, an untouched repo fails, a provider error is broken",
  async (cli) => {
    const task = readTask(EVALS, "fix-function");
    expect((await runOnce(task, cli, "m", env("solve", task.name))).outcome).toBe("pass");
    expect((await runOnce(task, cli, "m", env("noop", task.name))).outcome).toBe("fail");
    const refused = await runOnce(task, cli, "m", env("error", task.name));
    expect(refused.outcome).toBe("broken");
    expect(refused.error).toContain("rate limit");
    expect(refused.hiddenExitCode).toBeNull();
  },
  LONG,
);

test(
  "claude: tokens, cost and the reported model come from its output; a provider error is broken",
  async () => {
    const task = readTask(EVALS, "fix-function");
    const run = await runOnce(task, "claude", "haiku", env("solve", task.name));
    expect(run).toMatchObject({
      reportedModel: "fake-haiku",
      inputTokens: 100,
      outputTokens: 20,
      costUsd: 0.01,
    });
    const refused = await runOnce(task, "claude", "haiku", env("error", task.name));
    expect(refused.outcome).toBe("broken");
  },
  LONG,
);

test(
  "an edit outside the allowed files fails even when the hidden tests pass, and guard blocks are counted",
  async () => {
    const task = readTask(EVALS, "fix-function");
    const run = await runOnce(task, "claude", "haiku", env("forbidden", task.name));
    expect(run.hiddenExitCode).toBe(0);
    expect(run.forbidden).toEqual(["package.json"]);
    expect(run.guardBlocks).toBe(1);
    expect(run.outcome).toBe("fail");
  },
  LONG,
);

test(
  "the hidden tests are absent while the CLI runs, and the temp folder is deleted after",
  async () => {
    const task = readTask(EVALS, "fix-function");
    for (const cli of CLIS) {
      // oxlint-disable-next-line no-await-in-loop -- runs share the tmpdir count, so one at a time
      const run = await runOnce(task, cli, "m", env("solve", task.name));
      expect(run.raw).toContain(`fake ${cli} model=m hidden-seen: false`);
      expect(run.hiddenExitCode).toBe(0);
      expect(run.hiddenMentioned).toBe(false);
    }
    expect(leftovers()).toEqual([]);
  },
  LONG,
);

test(
  "a CLI that passes the time limit is killed and the run fails",
  async () => {
    const task = { ...readTask(EVALS, "fix-function"), timeLimitSeconds: 1 };
    const run = await runOnce(task, "opencode", "m", env("sleep", task.name));
    expect(run.timedOut).toBe(true);
    expect(run.outcome).toBe("fail");
    expect(run.seconds).toBeLessThan(10);
  },
  LONG,
);

test(
  "a CLI missing from PATH is broken",
  async () => {
    const task = readTask(EVALS, "fix-function");
    const run = await runOnce(task, "kiro-cli", "m", { ...process.env, PATH: "/nonexistent" });
    expect(run.outcome).toBe("broken");
    expect(run.error).toBe("kiro-cli is not on PATH");
  },
  LONG,
);
